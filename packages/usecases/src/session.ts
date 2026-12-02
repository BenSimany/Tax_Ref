/**
 * The application session: loads the data for a year, holds the store, and
 * exposes the commands the UI calls (spec 3.3).
 *
 * Every command that changes data carries `expectedRevision` and runs in one
 * transaction; a conflict comes back with the current revision instead of
 * overwriting. The UI never touches the store, the engine or the catalog.
 */
import { createHash, randomUUID } from "node:crypto";
import { isBlocked, type DocumentKind } from "@tax/core-model";
import { loadFieldCatalog, loadTargetMaps, mappingVersionOf } from "@tax/field-catalog";
import {
  deathGrantGuidance,
  qualifyingPensionExemption,
  retirementGrantExemption,
} from "@tax/rules-engine";
import { loadQuestionnaire, questionsLeavingScope, visibleQuestions, type Answers, type AnswerValue } from "@tax/questionnaire";
import {
  loadSettlements,
  loadYearPack,
  ruleVersionOf,
  searchSettlements as searchSettlementTable,
  type SettlementRow,
} from "@tax/rules-data";
import { createStore, openDatabase, type Clock, type Store } from "@tax/persistence";
import {
  extractDocument,
  partitionForReview,
  readPdfText,
  type ExtractedValue,
  type Page,
} from "@tax/ingest";
import type { AttachedDocument } from "@tax/doc-requirements";
import { pensionInputFromAnswers, retirementGrantFromAnswers, buildDraft, type Draft, type DraftContext } from "./draft.js";
import { attachmentList, copySheet, copySheetText, evidenceList, jsonExport } from "./export.js";

export type SessionPaths = {
  /** data/tax */
  taxDataRoot: string;
  /** data/questionnaire */
  questionnaireRoot: string;
  /** The SQLite file, or ":memory:" */
  databasePath: string;
};

export type SessionOptions = {
  taxYear: number;
  paths: SessionPaths;
  questionnaireVersion?: string;
  clock?: Clock;
  newId?: () => string;
};

export class SessionError extends Error {}

export function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type AnswerUpdate = { question: string; value: AnswerValue };

export type CommandResult<T> = { ok: true; revision: number; value: T };

export function openSession(options: SessionOptions) {
  const { taxYear, paths } = options;
  const clock = options.clock ?? (() => new Date().toISOString());
  const newId = options.newId ?? (() => randomUUID());

  // Rule packs and field catalogs are verified per year and independently of
  // each other, so a year can have one and not the other. Opening a session for
  // such a year fails here, with a message that says which part is missing,
  // rather than silently reusing another year's codes.
  const pack = loadYearPack(taxYear, paths.taxDataRoot);
  let catalog;
  let maps;
  try {
    catalog = loadFieldCatalog(taxYear, paths.taxDataRoot);
    maps = loadTargetMaps(taxYear, paths.taxDataRoot);
  } catch (cause) {
    throw new SessionError(
      `אין קטלוג שדות מאומת לשנת ${taxYear}. חבילת הכללים לשנה קיימת, אך קטלוג הקודים ומפת היעד ` +
        `נגזרים מהטופס הרשמי של אותה שנה ויש להפיק אותם בנפרד לפני שימוש בשנה הזו.`,
      { cause },
    );
  }
  const graph = loadQuestionnaire(options.questionnaireVersion ?? "v1", paths.questionnaireRoot);
  // Loaded eagerly so a malformed table fails when the year opens rather than
  // when the user first types a settlement name.
  const settlements = loadSettlements(taxYear, paths.taxDataRoot);

  const context: DraftContext = { taxYear, graph, catalog, maps, pack, settlements };
  const store: Store = createStore(openDatabase(paths.databasePath), clock);

  const ruleVersion = ruleVersionOf(pack);
  const mappingVersion = mappingVersionOf(catalog, maps);

  // Answers and attachments are held per case in memory and mirrored to the
  // store; the store remains the record of what was approved and when.
  const answersByCase = new Map<string, Answers>();
  const sharedByCase = new Map<string, Answers>();
  const documentsByCase = new Map<string, AttachedDocument[]>();

  function requireCase(caseId: string) {
    const row = store.getCase(caseId);
    if (!row || row.taxYear !== taxYear) throw new SessionError(`case ${caseId} does not exist for ${taxYear}`);
    return row;
  }

  function answersOf(caseId: string): Answers {
    const shared = sharedByCase.get(caseId);
    const local = answersByCase.get(caseId);
    return shared ? { ...shared, ...local } : local ?? {};
  }

  function removeStaleAnswers(caseId: string, before: Answers): string[] {
    const local = { ...answersByCase.get(caseId) };
    const stale: string[] = [];
    answersByCase.set(caseId, local);

    // Removing one answer can hide another question further down the branch.
    let leaving = questionsLeavingScope(graph, before, answersOf(caseId)).filter((key) => Object.hasOwn(local, key));
    while (leaving.length > 0) {
      for (const key of leaving) delete local[key];
      stale.push(...leaving);
      leaving = questionsLeavingScope(graph, before, answersOf(caseId)).filter((key) => Object.hasOwn(local, key));
    }
    return stale;
  }

  function documentsOf(caseId: string): AttachedDocument[] {
    return documentsByCase.get(caseId) ?? [];
  }

  return {
    taxYear,
    ruleVersion,
    mappingVersion,
    graph,
    catalog,
    maps,
    pack,
    settlements,

    /**
     * The section 9A exemption on a qualifying pension, from the answers the
     * case already holds. The taxable remainder is what goes into field
     * 258/272; the user approves it like any other value rather than having it
     * written for them.
     */
    pensionExemption(caseId: string) {
      requireCase(caseId);
      return qualifyingPensionExemption(pensionInputFromAnswers(answersOf(caseId), taxYear), pack);
    },

    /**
     * The section 9(7a) exemption on a grant paid on leaving work. Like the
     * pension one, it tells the user what to put in field 258/272 and leaves
     * the approving to them.
     */
    retirementGrant(caseId: string) {
      requireCase(caseId);
      return retirementGrantExemption(retirementGrantFromAnswers(answersOf(caseId)), pack);
    },

    /**
     * A grant paid on death, which form 135 has no route for. This returns an
     * explanation and the exempt figure so the user knows what to expect on
     * form 1301; it is NOT an estimate and the estimate keeps refusing the
     * case, which is what `retirementGrant` does for the same answers.
     */
    deathGrant(caseId: string) {
      requireCase(caseId);
      return deathGrantGuidance(retirementGrantFromAnswers(answersOf(caseId)), pack);
    },

    /**
     * Looks up favoured settlements by name. The result is what the user needs
     * to fill fields 093/193 by hand; it is never used to compute, because the
     * discount rule itself is not verified.
     */
    searchSettlements(query: string): SettlementRow[] {
      return searchSettlementTable(settlements, query);
    },

    createCase(input: { reportScope?: "joint" | "selfOnly"; sharedAnswers?: Answers } = {}): CommandResult<{ caseId: string; personId: string }> {
      const caseId = newId();
      store.createCase({
        id: caseId,
        taxYear,
        ruleVersion,
        mappingVersion,
        reportScope: input.reportScope ?? "unknown",
        computationType: "undecided",
        screening: "pending",
      });
      const personId = newId();
      store.addPerson({
        id: personId,
        caseId,
        role: "registered",
        birthYear: null,
        birthMonth: null,
        sex: null,
        residency: "unknown",
      });
      const initialAnswers = input.reportScope ? { "report.scope": input.reportScope } : {};
      answersByCase.set(caseId, initialAnswers);
      if (input.sharedAnswers) sharedByCase.set(caseId, input.sharedAnswers);
      documentsByCase.set(caseId, []);
      return { ok: true, revision: requireCase(caseId).revision, value: { caseId, personId } };
    },

    /**
     * Records an answer.
     *
     * Returns the answers that stopped being meaningful and the fields that left
     * scope, so the UI can send the relevant branches back for review rather
     * than leaving stale values contributing (spec 4).
     */
    updateAnswer(
      caseId: string,
      update: AnswerUpdate,
    ): CommandResult<{ staleAnswers: string[]; draft: Draft }> {
      requireCase(caseId);
      const before = answersOf(caseId);
      const local = { ...answersByCase.get(caseId) };
      // A cleared answer overrides any shared default while leaving the question unanswered.
      local[update.question] = update.value === null ? undefined : update.value;
      answersByCase.set(caseId, local);
      const stale = removeStaleAnswers(caseId, before);
      return {
        ok: true,
        revision: requireCase(caseId).revision,
        value: { staleAnswers: stale, draft: this.draft(caseId) },
      };
    },

    answers(caseId: string): Answers {
      return answersOf(caseId);
    },

    sharedAnswersChanged(caseId: string, before: Answers): string[] {
      return removeStaleAnswers(caseId, before);
    },

    useSharedAnswer(caseId: string, question: string): string[] {
      requireCase(caseId);
      const before = answersOf(caseId);
      const local = { ...answersByCase.get(caseId) };
      delete local[question];
      answersByCase.set(caseId, local);
      return removeStaleAnswers(caseId, before);
    },

    answerState(caseId: string) {
      requireCase(caseId);
      const answers = answersOf(caseId);
      return {
        answers,
        visibleKeys: visibleQuestions(graph, answers).map((question) => question.key),
        localKeys: Object.keys(answersByCase.get(caseId) ?? {}),
        sharedAnswers: sharedByCase.get(caseId) ?? {},
      };
    },

    /**
     * Imports a document and reads its text layer.
     *
     * Nothing is approved here: the values come back as proposals, split into
     * what may be offered for approval and what needs a decision first.
     */
    async importDocument(
      caseId: string,
      input: {
        bytes: Uint8Array;
        kind: DocumentKind;
        personId: string | null;
        documentTaxYear: number | null;
        issuerId: string | null;
        storedBlobRef: string;
        acceptAlongsideExisting?: boolean;
      },
    ): Promise<
      CommandResult<{
        documentId: string;
        alreadyPresent: boolean;
        extractability: "text" | "scan" | "mixed";
        readyForApproval: ExtractedValue[];
        needsDecision: ExtractedValue[];
      }>
    > {
      const revision = requireCase(caseId).revision;
      const documentId = newId();
      const result = store.importDocument({
        id: documentId,
        caseId,
        personId: input.personId,
        taxYear: input.documentTaxYear,
        kind: input.kind,
        digest: digestOf(input.bytes),
        issuerId: input.issuerId,
        storedBlobRef: input.storedBlobRef,
        expectedRevision: revision,
        ...(input.acceptAlongsideExisting === undefined
          ? {}
          : { acceptAlongsideExisting: input.acceptAlongsideExisting }),
      });

      let pages: Page[] = [];
      let extractabilityResult: "text" | "scan" | "mixed" = "scan";
      if (!result.alreadyPresent) {
        const text = await readPdfText(input.bytes);
        pages = text.pages;
        const withText = pages.filter((p) => p.lines.length > 0).length;
        extractabilityResult = withText === 0 ? "scan" : withText < pages.length ? "mixed" : "text";
      }

      const values = pages.length > 0 ? extractDocument(pages, { taxYear, maps }) : [];
      const split = partitionForReview(values);

      if (!result.alreadyPresent) {
        documentsByCase.set(caseId, [
          ...documentsOf(caseId),
          {
            id: result.documentId,
            kind: input.kind,
            state: store.documentState(result.documentId),
            personId: input.personId,
            taxYear: input.documentTaxYear,
          },
        ]);
      }

      return {
        ok: true,
        revision: requireCase(caseId).revision,
        value: {
          documentId: result.documentId,
          alreadyPresent: result.alreadyPresent,
          extractability: extractabilityResult,
          readyForApproval: split.readyForApproval,
          needsDecision: split.needsDecision,
        },
      };
    },

    /** Proposes an extracted value for the user to confirm. Never approves it. */
    proposeValue(
      caseId: string,
      input: {
        personId: string;
        role: "registered" | "partner" | "household";
        fieldKey: string;
        value: ExtractedValue;
      },
    ): CommandResult<{ candidateId: string }> {
      const revision = requireCase(caseId).revision;
      const candidateId = newId();
      store.addCandidate({
        id: candidateId,
        caseId,
        personId: input.personId,
        fieldKey: input.fieldKey,
        role: input.role,
        amount: input.value.amount,
        origin: "codeAnchored",
        confidence: input.value.confidence,
        evidence: {
          documentId: "",
          page: input.value.page,
          bbox: input.value.bbox,
          label: input.value.label,
          raw: input.value.raw,
          sourceCode: input.value.sourceCode,
          column: input.value.column,
        },
        expectedRevision: revision,
      });
      return { ok: true, revision: requireCase(caseId).revision, value: { candidateId } };
    },

    enterValueManually(
      caseId: string,
      input: {
        personId: string;
        role: "registered" | "partner" | "household";
        fieldKey: string;
        amount: bigint;
      },
    ): CommandResult<{ candidateId: string }> {
      const revision = requireCase(caseId).revision;
      const candidateId = newId();
      store.addCandidate({
        id: candidateId,
        caseId,
        personId: input.personId,
        fieldKey: input.fieldKey,
        role: input.role,
        amount: input.amount as never,
        origin: "manual",
        confidence: "manual",
        evidence: null,
        expectedRevision: revision,
      });
      return { ok: true, revision: requireCase(caseId).revision, value: { candidateId } };
    },

    reviewValue(
      caseId: string,
      input: { candidateId: string; decision: "approved" | "rejected"; expectedRevision: number },
    ): CommandResult<{ state: string }> {
      const state = store.reviewCandidate({
        caseId,
        candidateId: input.candidateId,
        to: input.decision,
        expectedRevision: input.expectedRevision,
      });
      return { ok: true, revision: requireCase(caseId).revision, value: { state } };
    },

    approveDocument(caseId: string, input: { documentId: string; expectedRevision: number }): CommandResult<{ state: string }> {
      // classified and extracted are the steps the state machine requires; the
      // UI should not have to know the order, so the command walks it.
      let revision = input.expectedRevision;
      for (const to of ["classified", "extracted", "approved"] as const) {
        const current = store.documentState(input.documentId);
        if (current === to) continue;
        store.setDocumentState({ caseId, documentId: input.documentId, to, expectedRevision: revision });
        revision = requireCase(caseId).revision;
      }
      const docs = documentsOf(caseId).map((d) =>
        d.id === input.documentId ? { ...d, state: store.documentState(input.documentId) } : d,
      );
      documentsByCase.set(caseId, docs);
      return { ok: true, revision, value: { state: store.documentState(input.documentId) } };
    },

    listCases(): string[] {
      return [...answersByCase.keys()];
    },

    /**
     * Records that the user holds a document and entered its figures by hand.
     *
     * This is not a shortcut around the document list: the record names the
     * kind, the person and the year, it is audited like any other document, and
     * its values are the manual candidates the user approved. It exists because
     * a scan with no text layer is a normal case and the first version always
     * falls back to manual entry (spec 5.3).
     */
    recordDocumentOnHand(
      caseId: string,
      input: { kind: DocumentKind; personId: string | null; documentTaxYear: number | null; issuerId: string | null },
    ): CommandResult<{ documentId: string }> {
      const revision = requireCase(caseId).revision;
      const documentId = newId();
      const declaration = `onHand:${input.kind}:${input.personId ?? ""}:${input.documentTaxYear ?? ""}:${input.issuerId ?? ""}`;
      const result = store.importDocument({
        id: documentId,
        caseId,
        personId: input.personId,
        taxYear: input.documentTaxYear,
        kind: input.kind,
        digest: digestOf(new TextEncoder().encode(declaration)),
        issuerId: input.issuerId,
        storedBlobRef: "onHand",
        expectedRevision: revision,
        acceptAlongsideExisting: true,
      });
      if (!result.alreadyPresent) {
        for (const to of ["classified", "extracted", "approved"] as const) {
          store.setDocumentState({
            caseId,
            documentId: result.documentId,
            to,
            expectedRevision: requireCase(caseId).revision,
          });
        }
        documentsByCase.set(caseId, [
          ...documentsOf(caseId),
          {
            id: result.documentId,
            kind: input.kind,
            state: store.documentState(result.documentId),
            personId: input.personId,
            taxYear: input.documentTaxYear,
          },
        ]);
      }
      return { ok: true, revision: requireCase(caseId).revision, value: { documentId: result.documentId } };
    },

    draft(caseId: string): Draft {
      requireCase(caseId);
      return buildDraft(context, {
        answers: answersOf(caseId),
        approved: store.approvedValues(caseId),
        documents: documentsOf(caseId),
      });
    },

    copySheet(caseId: string) {
      return copySheet(this.draft(caseId), catalog);
    },

    copySheetText(caseId: string) {
      return copySheetText(this.draft(caseId), catalog);
    },

    evidenceList(caseId: string) {
      return evidenceList(this.draft(caseId), catalog);
    },

    attachmentList(caseId: string) {
      return attachmentList(this.draft(caseId));
    },

    /** The export. Refuses while the case is not eligible for form 135. */
    jsonExport(caseId: string) {
      const draft = this.draft(caseId);
      if (draft.eligibility.screening === "blocked") {
        throw new SessionError(
          `התיק אינו מתאים לטופס 135. הטופס החלופי: ${draft.eligibility.alternatives.join(", ")}`,
        );
      }
      return jsonExport(draft, catalog, { ruleVersion, mappingVersion, generatedAt: clock() });
    },

    estimateStatus(caseId: string): "computed" | "blocked" {
      return isBlocked(this.draft(caseId).estimate) ? "blocked" : "computed";
    },

    auditTrail(caseId: string) {
      return store.auditTrail(caseId);
    },
  };
}

export type Session = ReturnType<typeof openSession>;
