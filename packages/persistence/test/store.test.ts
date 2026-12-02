import { beforeEach, describe, expect, it } from "vitest";
import { agorot, shekels, toExactString, TransitionError } from "@tax/core-model";
import {
  createStore,
  CryptoError,
  decryptJson,
  DuplicateDocumentError,
  encryptJson,
  encryptPayload,
  decryptPayload,
  generateKey,
  keyFromBytes,
  LATEST_VERSION,
  migrate,
  openInMemoryDatabase,
  ReplacementDecisionRequired,
  RevisionConflictError,
  StoreError,
  type Store,
} from "@tax/persistence";

let ticks = 0;
const clock = () => `2026-11-13T10:00:${String(ticks++).padStart(2, "0")}.000Z`;

let store: Store;

function freshCase(): { caseId: string; personId: string } {
  const caseId = "case-1";
  store.createCase({
    id: caseId,
    taxYear: 2025,
    ruleVersion: "2025.v2.2026-11-13",
    mappingVersion: "135.2025.c1t1.2026-11-13",
    reportScope: "selfOnly",
    computationType: "undecided",
    screening: "pending",
  });
  const personId = "person-1";
  store.addPerson({
    id: personId,
    caseId,
    role: "registered",
    birthYear: 1990,
    birthMonth: 6,
    sex: "male",
    residency: "resident",
  });
  return { caseId, personId };
}

function doc(over: Partial<Parameters<Store["importDocument"]>[0]> = {}) {
  return {
    id: "doc-1",
    caseId: "case-1",
    personId: "person-1",
    taxYear: 2025,
    kind: "form106" as const,
    digest: "a".repeat(64),
    issuerId: "employer-a",
    storedBlobRef: "blob-1",
    expectedRevision: 0,
    ...over,
  };
}

function candidate(over: Partial<Parameters<Store["addCandidate"]>[0]> = {}) {
  return {
    id: "cand-1",
    caseId: "case-1",
    personId: "person-1",
    fieldKey: "salary",
    role: "registered" as const,
    amount: shekels(70000),
    origin: "codeAnchored" as const,
    confidence: "matched" as const,
    evidence: {
      documentId: "doc-1",
      page: 1,
      bbox: [0.1, 0.2, 0.3, 0.4] as [number, number, number, number],
      label: "סך כל התשלומים החייבים במס",
      raw: "70,000",
      sourceCode: "158",
      column: "current" as const,
    },
    expectedRevision: 1,
    ...over,
  };
}

beforeEach(() => {
  ticks = 0;
  store = createStore(openInMemoryDatabase(), clock);
});

describe("schema", () => {
  it("migrates a fresh database to the latest version", () => {
    const db = openInMemoryDatabase();
    expect(migrate(db)).toBe(LATEST_VERSION);
    // Migration is idempotent.
    expect(migrate(db)).toBe(LATEST_VERSION);
  });

  it("enforces foreign keys", () => {
    expect(() =>
      store.addPerson({
        id: "p",
        caseId: "no-such-case",
        role: "registered",
        birthYear: null,
        birthMonth: null,
        sex: null,
        residency: "unknown",
      }),
    ).toThrow();
  });
});

describe("optimistic concurrency", () => {
  it("refuses a command built on a stale revision, without overwriting", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    expect(store.getCase(caseId)!.revision).toBe(1);

    // A second command still carrying revision 0.
    expect(() => store.importDocument(doc({ id: "doc-2", digest: "b".repeat(64), issuerId: "employer-b" }))).toThrow(
      RevisionConflictError,
    );
    // Nothing was written.
    expect(() => store.documentState("doc-2")).toThrow(StoreError);
    expect(store.getCase(caseId)!.revision).toBe(1);
  });

  it("reports the revision the caller should retry with", () => {
    freshCase();
    store.importDocument(doc());
    try {
      store.importDocument(doc({ id: "doc-2", digest: "b".repeat(64), issuerId: "employer-b" }));
      throw new Error("expected a conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(RevisionConflictError);
      expect((error as RevisionConflictError).actual).toBe(1);
    }
  });
});

describe("duplicate and replacement rules", () => {
  it("returns the existing document when the same file is imported twice", () => {
    freshCase();
    const first = store.importDocument(doc());
    expect(first.alreadyPresent).toBe(false);
    const second = store.importDocument(doc({ id: "doc-2", expectedRevision: 1 }));
    expect(second).toEqual({ documentId: "doc-1", alreadyPresent: true });
  });

  it("asks the user to decide when a different file arrives for the same person, issuer and year", () => {
    freshCase();
    store.importDocument(doc());
    expect(() =>
      store.importDocument(doc({ id: "doc-2", digest: "b".repeat(64), expectedRevision: 1 })),
    ).toThrow(ReplacementDecisionRequired);
  });

  it("accepts both once the user has decided they are both valid", () => {
    freshCase();
    store.importDocument(doc());
    const second = store.importDocument(
      doc({ id: "doc-2", digest: "b".repeat(64), expectedRevision: 1, acceptAlongsideExisting: true }),
    );
    expect(second.alreadyPresent).toBe(false);
  });

  it("does not treat two employers in the same year as a duplicate", () => {
    freshCase();
    store.importDocument(doc());
    const second = store.importDocument(
      doc({ id: "doc-2", digest: "b".repeat(64), issuerId: "employer-b", expectedRevision: 1 }),
    );
    expect(second.alreadyPresent).toBe(false);
  });

  it("supersedes the old document and withdraws its values in one step", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    store.addCandidate(candidate());
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "classified", expectedRevision: 3 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "extracted", expectedRevision: 4 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "approved", expectedRevision: 5 });
    expect(store.approvedValues(caseId)).toHaveLength(1);

    store.replaceDocument({
      caseId,
      oldDocumentId: "doc-1",
      newDocument: {
        id: "doc-2",
        caseId,
        personId: "person-1",
        taxYear: 2025,
        kind: "form106",
        digest: "b".repeat(64),
        issuerId: "employer-a",
        storedBlobRef: "blob-2",
      },
      expectedRevision: 6,
    });
    expect(store.documentState("doc-1")).toBe("superseded");
    // The corrected form 106 replaced it, so the old values no longer count.
    expect(store.approvedValues(caseId)).toHaveLength(0);
  });
});

describe("document state machine", () => {
  it("refuses an illegal transition", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    // imported cannot jump straight to approved.
    expect(() => store.setDocumentState({ caseId, documentId: "doc-1", to: "approved", expectedRevision: 1 })).toThrow(
      TransitionError,
    );
  });

  it("reopening an approved document withdraws its values until it is approved again", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    store.addCandidate(candidate());
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "classified", expectedRevision: 3 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "extracted", expectedRevision: 4 });
    store.setDocumentState({ caseId, documentId: "doc-1", to: "approved", expectedRevision: 5 });
    expect(store.approvedValues(caseId)).toHaveLength(1);

    store.setDocumentState({ caseId, documentId: "doc-1", to: "extracted", expectedRevision: 6 });
    expect(store.approvedValues(caseId)).toHaveLength(0);
  });
});

describe("candidates", () => {
  it("starts proposed and contributes nothing until approved", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    store.addCandidate(candidate());
    expect(store.approvedValues(caseId)).toHaveLength(0);
  });

  it("only counts a candidate whose document is approved", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    store.addCandidate(candidate());
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 });
    // The document is still only imported, so the value does not count yet.
    expect(store.approvedValues(caseId)).toHaveLength(0);
  });

  it("counts a manual value with no document", () => {
    const { caseId } = freshCase();
    store.addCandidate(candidate({ origin: "manual", confidence: "manual", evidence: null, expectedRevision: 0 }));
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 1 });
    const values = store.approvedValues(caseId);
    expect(values).toHaveLength(1);
    expect(toExactString(values[0]!.amount)).toBe("70000.00");
  });

  it("keeps an approved zero as a value", () => {
    const { caseId } = freshCase();
    store.addCandidate(
      candidate({ amount: agorot(0), origin: "manual", confidence: "manual", evidence: null, expectedRevision: 0 }),
    );
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 1 });
    expect(toExactString(store.approvedValues(caseId)[0]!.amount)).toBe("0.00");
  });

  it("corrects a value atomically: the old one out, the new one in", () => {
    const { caseId } = freshCase();
    store.addCandidate(candidate({ origin: "manual", confidence: "manual", evidence: null, expectedRevision: 0 }));
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 1 });

    store.correctCandidate({
      caseId,
      replaces: "cand-1",
      replacement: {
        ...candidate({ id: "cand-2", amount: shekels(71000), origin: "manual", confidence: "manual", evidence: null }),
      },
      expectedRevision: 2,
    });
    const values = store.approvedValues(caseId);
    expect(values).toHaveLength(1);
    expect(toExactString(values[0]!.amount)).toBe("71000.00");
  });

  it("refuses to revive a rejected candidate", () => {
    const { caseId } = freshCase();
    store.addCandidate(candidate({ origin: "manual", confidence: "manual", evidence: null, expectedRevision: 0 }));
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "rejected", expectedRevision: 1 });
    expect(() => store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 })).toThrow(
      TransitionError,
    );
  });

  it("sums two employers for the same code", () => {
    const { caseId } = freshCase();
    store.addCandidate(candidate({ origin: "manual", confidence: "manual", evidence: null, expectedRevision: 0 }));
    store.addCandidate(
      candidate({ id: "cand-2", amount: shekels(50000), origin: "manual", confidence: "manual", evidence: null, expectedRevision: 1 }),
    );
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 });
    store.reviewCandidate({ caseId, candidateId: "cand-2", to: "approved", expectedRevision: 3 });
    const values = store.approvedValues(caseId);
    expect(values.map((v) => toExactString(v.amount))).toEqual(["70000.00", "50000.00"]);
  });
});

describe("the audit trail", () => {
  it("records who changed what, and the state it moved between", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    store.addCandidate(candidate());
    store.reviewCandidate({ caseId, candidateId: "cand-1", to: "approved", expectedRevision: 2 });

    const trail = store.auditTrail(caseId);
    expect(trail.map((e) => e.action)).toEqual([
      "createCase",
      "addPerson",
      "importDocument",
      "addCandidate",
      "reviewCandidate",
    ]);
    const review = trail.at(-1)!;
    expect(review.previousState).toBe("proposed");
    expect(review.nextState).toBe("approved");
    expect(review.revision).toBe(3);
  });

  it("writes nothing when the command fails", () => {
    const { caseId } = freshCase();
    store.importDocument(doc());
    expect(() => store.importDocument(doc({ id: "doc-9", digest: "c".repeat(64), issuerId: "x" }))).toThrow();
    // The failed import left no audit event behind.
    expect(store.auditTrail(caseId).filter((e) => e.entityId === "doc-9")).toHaveLength(0);
  });
});

describe("payload encryption", () => {
  const key = generateKey();

  it("round trips a payload", () => {
    const sealed = encryptPayload(key, Buffer.from("תלוש שכר", "utf8"), "documents:doc-1");
    expect(decryptPayload(key, sealed, "documents:doc-1").toString("utf8")).toBe("תלוש שכר");
  });

  it("round trips json", () => {
    const sealed = encryptJson(key, { idNumber: "000000000", name: "דמו" }, "persons:person-1");
    expect(decryptJson<{ name: string }>(key, sealed, "persons:person-1").name).toBe("דמו");
  });

  it("uses a fresh nonce, so the same plaintext never produces the same bytes", () => {
    const a = encryptPayload(key, Buffer.from("same"), "aad");
    const b = encryptPayload(key, Buffer.from("same"), "aad");
    expect(a.equals(b)).toBe(false);
  });

  it("refuses a payload moved to another row", () => {
    const sealed = encryptPayload(key, Buffer.from("x"), "documents:doc-1");
    expect(() => decryptPayload(key, sealed, "documents:doc-2")).toThrow(CryptoError);
  });

  it("refuses a tampered payload rather than returning anything", () => {
    const sealed = encryptPayload(key, Buffer.from("x"), "aad");
    sealed[sealed.length - 1] ^= 0xff;
    expect(() => decryptPayload(key, sealed, "aad")).toThrow(CryptoError);
  });

  it("refuses the wrong key", () => {
    const sealed = encryptPayload(key, Buffer.from("x"), "aad");
    expect(() => decryptPayload(generateKey(), sealed, "aad")).toThrow(CryptoError);
  });

  it("refuses a key of the wrong length", () => {
    expect(() => keyFromBytes(new Uint8Array(16))).toThrow(CryptoError);
  });

  it("refuses a truncated payload", () => {
    expect(() => decryptPayload(key, new Uint8Array(4), "aad")).toThrow(CryptoError);
  });
});
