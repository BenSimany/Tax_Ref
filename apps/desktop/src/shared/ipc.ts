/**
 * The IPC contract. Shared by main, preload and renderer so the surface is
 * defined in one place and cannot widen by accident (spec 2.2 rule 3).
 *
 * Amounts cross as exact decimal strings of agorot, because bigint does not
 * survive structured cloning and a float would lose agorot.
 */
export const CHANNELS = {
  invoke: "tax:invoke",
} as const;

export type Role = "registered" | "partner" | "household";

export type ReportScope = "joint" | "selfOnly";
export type AnswerScope = "year" | "all" | "inherit";

export function canShareAnswer(question: { key: string; kind: string; showIf?: unknown; stage?: string | undefined }): boolean {
  // Conditional answers can become irrelevant in some years. Amounts, counts
  // and dates of events also need their own annual values.
  return question.key !== "report.scope" && question.showIf === undefined && question.stage !== "submission" &&
    ["yesNo", "yesNoUnknown", "single", "yearMonth"].includes(question.kind);
}

export type Invocation =
  | { kind: "years" }
  | { kind: "searchSettlements"; query: string }
  | { kind: "pensionExemption"; caseId: string }
  | { kind: "retirementGrant"; caseId: string }
  | { kind: "deathGrant"; caseId: string }
  | { kind: "openYear"; taxYear: number }
  | { kind: "questionnaire" }
  | { kind: "createCase"; reportScope: ReportScope }
  | { kind: "createYearGroup"; taxYears: number[]; reportScope: ReportScope }
  | { kind: "answers"; caseId: string }
  | { kind: "updateAnswer"; caseId: string; question: string; value: unknown; scope?: AnswerScope }
  | { kind: "draft"; caseId: string }
  | {
      kind: "enterValue";
      caseId: string;
      personId: string;
      role: Role;
      fieldKey: string;
      /** Agorot as an exact integer string. */
      amountAgorot: string;
    }
  | {
      kind: "reviewValue";
      caseId: string;
      candidateId: string;
      decision: "approved" | "rejected";
      expectedRevision: number;
    }
  | {
      kind: "recordDocumentOnHand";
      caseId: string;
      documentKind: string;
      personId: string | null;
      documentTaxYear: number | null;
      issuerId: string | null;
    }
  | {
      kind: "importDocument";
      caseId: string;
      documentKind: string;
      personId: string | null;
      documentTaxYear: number | null;
      issuerId: string | null;
    }
  | { kind: "copySheet"; caseId: string }
  | { kind: "exportDraft"; caseId: string }
  | { kind: "openGovernmentLink"; url: string }
  | { kind: "auditTrail"; caseId: string };

export type InvocationResult =
  | { ok: true; value: unknown }
  | { ok: false; message: string };

/** What the preload exposes on `window.tax`. */
export type TaxBridge = {
  invoke: (invocation: Invocation) => Promise<InvocationResult>;
};
