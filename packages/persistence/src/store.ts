/**
 * Repositories and the commands that change data (spec 3.3).
 *
 * Every command takes `expectedRevision`. A conflict returns the current state
 * instead of overwriting it. The change and its audit event are written in one
 * transaction.
 */
import {
  candidateContributes,
  transitionCandidate,
  transitionDocument,
  type Agorot,
  type CandidateState,
  type DocumentKind,
  type DocumentState,
  type Role,
} from "@tax/core-model";
import { inTransaction, StoreError, type Db } from "./db.js";

export type Clock = () => string;

/** ISO timestamp provider. Injected so tests are deterministic. */
export const systemClock: Clock = () => new Date().toISOString();

export class RevisionConflictError extends StoreError {
  constructor(
    readonly caseId: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`revision conflict on case ${caseId}: expected ${expected}, the stored revision is ${actual}`);
  }
}

export class DuplicateDocumentError extends StoreError {
  constructor(readonly existingDocumentId: string) {
    super(`this file is already in the case as document ${existingDocumentId}`);
  }
}

export class ReplacementDecisionRequired extends StoreError {
  constructor(readonly existingDocumentIds: readonly string[]) {
    super(
      `another document for the same person, issuer and year already exists (${existingDocumentIds.join(", ")}); ` +
        `the user must decide whether it is replaced or whether both are valid`,
    );
  }
}

export type CaseRow = {
  id: string;
  taxYear: number;
  ruleVersion: string;
  mappingVersion: string;
  revision: number;
  reportScope: "joint" | "selfOnly" | "unknown";
  computationType: "separate" | "joint" | "undecided";
  screening: "pending" | "blocked" | "eligible";
};

export type NewCandidate = {
  id: string;
  caseId: string;
  personId: string;
  fieldKey: string;
  role: Role | "household";
  amount: Agorot;
  origin: "codeAnchored" | "template" | "ocr" | "manual";
  confidence: "matched" | "ambiguous" | "manual";
  evidence: {
    documentId: string;
    page: number;
    bbox: [number, number, number, number] | null;
    label: string;
    raw: string;
    sourceCode: string | null;
    column: "current" | "prior" | "unknown";
  } | null;
};

type Ctx = { db: Db; clock: Clock };

export function createStore(db: Db, clock: Clock = systemClock) {
  const ctx: Ctx = { db, clock };
  return {
    createCase: (input: Omit<CaseRow, "revision">) => createCase(ctx, input),
    getCase: (id: string) => getCase(ctx, id),
    addPerson: (input: { id: string; caseId: string; role: Role; birthYear: number | null; birthMonth: number | null; sex: "male" | "female" | null; residency: "resident" | "nonResident" | "unknown" }) =>
      addPerson(ctx, input),
    importDocument: (input: ImportDocumentInput) => importDocument(ctx, input),
    setDocumentState: (input: { caseId: string; documentId: string; to: DocumentState; expectedRevision: number }) =>
      setDocumentState(ctx, input),
    replaceDocument: (input: ReplaceDocumentInput) => replaceDocument(ctx, input),
    addCandidate: (input: NewCandidate & { expectedRevision: number }) => addCandidate(ctx, input),
    reviewCandidate: (input: { caseId: string; candidateId: string; to: CandidateState; expectedRevision: number }) =>
      reviewCandidate(ctx, input),
    correctCandidate: (input: { caseId: string; replaces: string; replacement: NewCandidate; expectedRevision: number }) =>
      correctCandidate(ctx, input),
    approvedValues: (caseId: string) => approvedValues(ctx, caseId),
    auditTrail: (caseId: string) => auditTrail(ctx, caseId),
    documentState: (documentId: string) => documentState(ctx, documentId),
  };
}

export type Store = ReturnType<typeof createStore>;

function assertRevision(ctx: Ctx, caseId: string, expected: number): CaseRow {
  const row = getCase(ctx, caseId);
  if (!row) throw new StoreError(`case ${caseId} does not exist`);
  if (row.revision !== expected) throw new RevisionConflictError(caseId, expected, row.revision);
  return row;
}

function bumpRevision(ctx: Ctx, caseId: string): number {
  const next = ctx.db
    .prepare("UPDATE cases SET revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision")
    .get(ctx.clock(), caseId) as { revision: number } | undefined;
  if (!next) throw new StoreError(`case ${caseId} does not exist`);
  return Number(next.revision);
}

function audit(
  ctx: Ctx,
  input: {
    caseId: string;
    revision: number;
    action: string;
    entityId: string;
    previousState: string | null;
    nextState: string | null;
    actor?: "localUser" | "system";
  },
): void {
  ctx.db
    .prepare(
      `INSERT INTO audit_events (case_id, revision, timestamp, actor, action, entity_id, previous_state, next_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.caseId,
      input.revision,
      ctx.clock(),
      input.actor ?? "localUser",
      input.action,
      input.entityId,
      input.previousState,
      input.nextState,
    );
}

function createCase(ctx: Ctx, input: Omit<CaseRow, "revision">): CaseRow {
  return inTransaction(ctx.db, () => {
    const now = ctx.clock();
    ctx.db
      .prepare(
        `INSERT INTO cases (id, tax_year, rule_version, mapping_version, revision, report_scope,
                            computation_type, screening, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.taxYear,
        input.ruleVersion,
        input.mappingVersion,
        input.reportScope,
        input.computationType,
        input.screening,
        now,
        now,
      );
    audit(ctx, { caseId: input.id, revision: 0, action: "createCase", entityId: input.id, previousState: null, nextState: "pending" });
    return { ...input, revision: 0 };
  });
}

function getCase(ctx: Ctx, id: string): CaseRow | null {
  const row = ctx.db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row["id"]),
    taxYear: Number(row["tax_year"]),
    ruleVersion: String(row["rule_version"]),
    mappingVersion: String(row["mapping_version"]),
    revision: Number(row["revision"]),
    reportScope: row["report_scope"] as CaseRow["reportScope"],
    computationType: row["computation_type"] as CaseRow["computationType"],
    screening: row["screening"] as CaseRow["screening"],
  };
}

function addPerson(
  ctx: Ctx,
  input: {
    id: string;
    caseId: string;
    role: Role;
    birthYear: number | null;
    birthMonth: number | null;
    sex: "male" | "female" | null;
    residency: "resident" | "nonResident" | "unknown";
  },
): void {
  inTransaction(ctx.db, () => {
    ctx.db
      .prepare(
        `INSERT INTO persons (id, case_id, role, birth_year, birth_month, sex, residency, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(input.id, input.caseId, input.role, input.birthYear, input.birthMonth, input.sex, input.residency);
    const revision = getCase(ctx, input.caseId)?.revision ?? 0;
    audit(ctx, { caseId: input.caseId, revision, action: "addPerson", entityId: input.id, previousState: null, nextState: input.role });
  });
}

export type ImportDocumentInput = {
  id: string;
  caseId: string;
  personId: string | null;
  taxYear: number | null;
  kind: DocumentKind;
  digest: string;
  issuerId: string | null;
  storedBlobRef: string;
  expectedRevision: number;
  /** Set once the user has decided this document stands alongside an existing one. */
  acceptAlongsideExisting?: boolean;
};

/**
 * Imports a document.
 *
 * The same digest in the same case returns the existing document rather than
 * adding it twice. A different file for the same person, issuer and year needs a
 * decision from the user before it is stored (spec 5.5).
 */
function importDocument(ctx: Ctx, input: ImportDocumentInput): { documentId: string; alreadyPresent: boolean } {
  const existing = ctx.db
    .prepare("SELECT id FROM documents WHERE case_id = ? AND digest = ?")
    .get(input.caseId, input.digest) as { id: string } | undefined;
  if (existing) return { documentId: String(existing.id), alreadyPresent: true };

  if (!input.acceptAlongsideExisting && input.issuerId !== null && input.taxYear !== null) {
    const rows = ctx.db
      .prepare(
        `SELECT id FROM documents
         WHERE case_id = ? AND issuer_id = ? AND tax_year = ? AND person_id IS ? AND state NOT IN ('rejected','superseded')`,
      )
      .all(input.caseId, input.issuerId, input.taxYear, input.personId) as { id: string }[];
    if (rows.length > 0) {
      throw new ReplacementDecisionRequired(rows.map((r) => String(r.id)));
    }
  }

  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    ctx.db
      .prepare(
        `INSERT INTO documents (id, case_id, person_id, tax_year, kind, state, digest, issuer_id, replaces_id, stored_blob_ref, created_at)
         VALUES (?, ?, ?, ?, ?, 'imported', ?, ?, NULL, ?, ?)`,
      )
      .run(
        input.id,
        input.caseId,
        input.personId,
        input.taxYear,
        input.kind,
        input.digest,
        input.issuerId,
        input.storedBlobRef,
        ctx.clock(),
      );
    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "importDocument", entityId: input.id, previousState: null, nextState: "imported" });
    return { documentId: input.id, alreadyPresent: false };
  });
}

function documentState(ctx: Ctx, documentId: string): DocumentState {
  const row = ctx.db.prepare("SELECT state FROM documents WHERE id = ?").get(documentId) as
    | { state: string }
    | undefined;
  if (!row) throw new StoreError(`document ${documentId} does not exist`);
  return row.state as DocumentState;
}

function setDocumentState(
  ctx: Ctx,
  input: { caseId: string; documentId: string; to: DocumentState; expectedRevision: number },
): DocumentState {
  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    const from = documentState(ctx, input.documentId);
    // transitionDocument throws on an illegal move, so no screen can invent one.
    const to = transitionDocument(from, input.to);
    ctx.db.prepare("UPDATE documents SET state = ? WHERE id = ?").run(to, input.documentId);

    // Reopening an approved document withdraws its contribution until it is
    // approved again (spec 3.2).
    if (from === "approved" && to !== "superseded") {
      ctx.db
        .prepare("UPDATE candidates SET state = 'proposed' WHERE document_id = ? AND state = 'approved'")
        .run(input.documentId);
    }
    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "setDocumentState", entityId: input.documentId, previousState: from, nextState: to });
    return to;
  });
}

export type ReplaceDocumentInput = {
  caseId: string;
  oldDocumentId: string;
  newDocument: Omit<ImportDocumentInput, "expectedRevision" | "acceptAlongsideExisting">;
  expectedRevision: number;
};

/**
 * Replaces a document: the new one is stored and approved and the old one is
 * marked superseded, in one transaction (spec 3.2).
 */
function replaceDocument(ctx: Ctx, input: ReplaceDocumentInput): { documentId: string } {
  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    const oldState = documentState(ctx, input.oldDocumentId);
    const d = input.newDocument;
    ctx.db
      .prepare(
        `INSERT INTO documents (id, case_id, person_id, tax_year, kind, state, digest, issuer_id, replaces_id, stored_blob_ref, created_at)
         VALUES (?, ?, ?, ?, ?, 'imported', ?, ?, ?, ?, ?)`,
      )
      .run(d.id, d.caseId, d.personId, d.taxYear, d.kind, d.digest, d.issuerId, input.oldDocumentId, d.storedBlobRef, ctx.clock());

    const superseded = transitionDocument(oldState, "superseded");
    ctx.db.prepare("UPDATE documents SET state = ? WHERE id = ?").run(superseded, input.oldDocumentId);
    // A superseded document contributes nothing, so its approved values go too.
    ctx.db
      .prepare("UPDATE candidates SET state = 'rejected' WHERE document_id = ? AND state IN ('proposed','approved')")
      .run(input.oldDocumentId);

    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "replaceDocument", entityId: d.id, previousState: oldState, nextState: "imported" });
    audit(ctx, { caseId: input.caseId, revision, action: "supersedeDocument", entityId: input.oldDocumentId, previousState: oldState, nextState: superseded });
    return { documentId: d.id };
  });
}

function insertCandidateRow(ctx: Ctx, c: NewCandidate, state: CandidateState): void {
  ctx.db
    .prepare(
      `INSERT INTO candidates (id, case_id, person_id, field_key, role, amount, state, origin, confidence,
                               document_id, page, bbox, label, raw, source_code, year_column, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      c.id,
      c.caseId,
      c.personId,
      c.fieldKey,
      c.role,
      c.amount.toString(),
      state,
      c.origin,
      c.confidence,
      c.evidence?.documentId ?? null,
      c.evidence?.page ?? null,
      c.evidence?.bbox ? JSON.stringify(c.evidence.bbox) : null,
      c.evidence?.label ?? null,
      c.evidence?.raw ?? null,
      c.evidence?.sourceCode ?? null,
      c.evidence?.column ?? null,
      ctx.clock(),
    );
}

/** A new candidate always starts proposed. Nothing is approved automatically (spec 5.2). */
function addCandidate(ctx: Ctx, input: NewCandidate & { expectedRevision: number }): { candidateId: string } {
  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    insertCandidateRow(ctx, input, "proposed");
    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "addCandidate", entityId: input.id, previousState: null, nextState: "proposed" });
    return { candidateId: input.id };
  });
}

function candidateStateOf(ctx: Ctx, candidateId: string): CandidateState {
  const row = ctx.db.prepare("SELECT state FROM candidates WHERE id = ?").get(candidateId) as
    | { state: string }
    | undefined;
  if (!row) throw new StoreError(`candidate ${candidateId} does not exist`);
  return row.state as CandidateState;
}

function reviewCandidate(
  ctx: Ctx,
  input: { caseId: string; candidateId: string; to: CandidateState; expectedRevision: number },
): CandidateState {
  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    const from = candidateStateOf(ctx, input.candidateId);
    const to = transitionCandidate(from, input.to);
    ctx.db.prepare("UPDATE candidates SET state = ? WHERE id = ?").run(to, input.candidateId);
    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "reviewCandidate", entityId: input.candidateId, previousState: from, nextState: to });
    return to;
  });
}

/**
 * A correction is one transaction: the old value is rejected and the new one is
 * approved (spec 3.2). There is no moment where both count or neither does.
 */
function correctCandidate(
  ctx: Ctx,
  input: { caseId: string; replaces: string; replacement: NewCandidate; expectedRevision: number },
): { candidateId: string } {
  return inTransaction(ctx.db, () => {
    assertRevision(ctx, input.caseId, input.expectedRevision);
    const from = candidateStateOf(ctx, input.replaces);
    const rejected = transitionCandidate(from, "rejected");
    ctx.db.prepare("UPDATE candidates SET state = ? WHERE id = ?").run(rejected, input.replaces);
    insertCandidateRow(ctx, input.replacement, "approved");
    const revision = bumpRevision(ctx, input.caseId);
    audit(ctx, { caseId: input.caseId, revision, action: "correctCandidate", entityId: input.replacement.id, previousState: from, nextState: "approved" });
    return { candidateId: input.replacement.id };
  });
}

/**
 * The approved values, for deriving the target map. Only approved candidates of
 * documents that are themselves approved contribute.
 */
function approvedValues(
  ctx: Ctx,
  caseId: string,
): { fieldKey: string; role: Role | "household"; amount: Agorot; candidateId: string }[] {
  const rows = ctx.db
    .prepare(
      `SELECT c.id, c.field_key, c.role, c.amount, c.state
       FROM candidates c
       LEFT JOIN documents d ON d.id = c.document_id
       WHERE c.case_id = ?
         AND c.state = 'approved'
         AND (c.document_id IS NULL OR d.state = 'approved')
       ORDER BY c.created_at, c.id`,
    )
    .all(caseId) as { id: string; field_key: string; role: string; amount: string; state: string }[];
  return rows
    .filter((r) => candidateContributes(r.state as CandidateState))
    .map((r) => ({
      fieldKey: String(r.field_key),
      role: r.role as Role | "household",
      amount: BigInt(r.amount) as Agorot,
      candidateId: String(r.id),
    }));
}

function auditTrail(ctx: Ctx, caseId: string): {
  revision: number;
  action: string;
  entityId: string;
  previousState: string | null;
  nextState: string | null;
}[] {
  const rows = ctx.db
    .prepare("SELECT revision, action, entity_id, previous_state, next_state FROM audit_events WHERE case_id = ? ORDER BY seq")
    .all(caseId) as Record<string, unknown>[];
  return rows.map((r) => ({
    revision: Number(r["revision"]),
    action: String(r["action"]),
    entityId: String(r["entity_id"]),
    previousState: r["previous_state"] === null ? null : String(r["previous_state"]),
    nextState: r["next_state"] === null ? null : String(r["next_state"]),
  }));
}
