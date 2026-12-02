/**
 * The renderer's only way to reach anything. Every call goes over the bridge and
 * comes back as data; there is no tax logic on this side (spec 2.2 rule 3).
 */
import type { AnswerScope, Invocation, ReportScope, TaxBridge } from "../shared/ipc.js";

declare global {
  interface Window {
    tax: TaxBridge;
  }
}

export class ApiError extends Error {}

async function call<T>(invocation: Invocation): Promise<T> {
  const result = await window.tax.invoke(invocation);
  if (!result.ok) throw new ApiError(result.message);
  return result.value as T;
}

/** An amount as it crosses the bridge: an exact integer string of agorot. */
export type AmountString = string | null;

export type DerivedValue = {
  code: string;
  fieldKey: string;
  role: "registered" | "partner" | "household";
  state: "missing" | "pending" | "conflict" | "irrelevant" | "approved";
  amount: AmountString;
  candidateIds: string[];
};

export type TraceStep = { key: string; label: string; detail: string; amount: AmountString };

export type DraftView = {
  taxYear: number;
  eligibility: {
    screening: "pending" | "blocked" | "eligible";
    blocks: { questionKey: string; prompt: string; alternative: string | null; becauseUnknown: boolean }[];
    alternatives: string[];
    unanswered: string[];
  };
  form135: DerivedValue[];
  simulator: DerivedValue[];
  requirements: {
    kind: string;
    label: string;
    status: "missing" | "attached" | "needsReview" | "superseded";
    becauseOf: { questionKey: string; prompt: string }[];
    satisfiedBy: string[];
  }[];
  blockingRequirements: { label: string }[];
  fieldsInScope: string[];
  irrelevantFieldKeys: string[];
  outOfScopeFieldKeys: string[];
  creditPoints: number | null;
  estimateBlockedBecause: string[];
  estimate:
    | { kind: "blocked"; reason: string; needs: string[]; note?: string }
    | {
        kind: "computed";
        value: {
          taxableIncome: string;
          grossTax: string;
          creditPointsValue: string;
          otherCredits: string;
          taxAfterCredits: string;
          withheld: string;
          balance: string;
          direction: "refund" | "payment" | "nil";
          displayRoundingUnverified: boolean;
          people: {
            role: "registered" | "partner";
            taxableIncome: string;
            grossTax: string;
            creditPointsValue: string;
            otherCredits: string;
            taxAfterCredits: string;
          }[];
        };
        trace: TraceStep[];
      };
};

export type Question = {
  key: string;
  prompt: string;
  kind: string;
  options?: { value: string; label: string }[];
  note?: string;
  stage?: "questionnaire" | "submission";
  showIf?: unknown;
};

export type YearCase = { taxYear: number; caseId: string; personId: string };

export type AnswerState = {
  answers: Record<string, unknown>;
  visibleKeys: string[];
  localKeys: string[];
  sharedAnswers: Record<string, unknown>;
};

export type Questionnaire = {
  version: string;
  sections: { key: string; title: string; questions: string[] }[];
  questions: Question[];
};

export type CopySheetRow = {
  code: string;
  sectionTitle: string;
  label: string;
  role: string;
  value: string;
  display: string;
  state: string;
  note: string;
};

export type YearAvailability = { taxYear: number; usable: boolean; missing: string | null };

export type Settlement = {
  name: string;
  discountBps: number | null;
  incomeCeiling: string | null;
  symbol: number | null;
  ceilingCode: string | null;
  effectiveFrom: string | null;
  splitPeriod: boolean;
  appendix: string | null;
};

export type PensionExemptionView =
  | { kind: "blocked"; reason: string; needs: string[]; note?: string }
  | { kind: "computed"; exempt: string; taxable: string; ceilingForMonths: string };

export type RetirementGrantView =
  | { kind: "blocked"; reason: string; needs: string[]; note?: string }
  | { kind: "computed"; exempt: string; taxable: string; perYear: string };

/**
 * A death grant is guidance, not an estimate: form 135 has no route for it,
 * so the view carries the form to use instead and the rate cap that applies.
 */
export type DeathGrantView =
  | { kind: "blocked"; reason: string; needs: string[]; note?: string }
  | {
      kind: "computed";
      exempt: string;
      taxable: string;
      perYear: string;
      maxRateBps: number;
      requiredForm: string;
      alternativeRoutes: string[];
      trace: { label: string; detail: string }[];
    };

export const api = {
  retirementGrant: (caseId: string) => call<RetirementGrantView>({ kind: "retirementGrant", caseId }),
  deathGrant: (caseId: string) => call<DeathGrantView>({ kind: "deathGrant", caseId }),
  pensionExemption: (caseId: string) => call<PensionExemptionView>({ kind: "pensionExemption", caseId }),
  searchSettlements: (query: string) => call<Settlement[]>({ kind: "searchSettlements", query }),
  years: () => call<YearAvailability[]>({ kind: "years" }),
  openYear: (taxYear: number) =>
    call<{ taxYear: number; ruleVersion: string; mappingVersion: string }>({ kind: "openYear", taxYear }),
  questionnaire: () => call<Questionnaire>({ kind: "questionnaire" }),
  createYearGroup: (taxYears: number[], reportScope: ReportScope) =>
    call<YearCase[]>({ kind: "createYearGroup", taxYears, reportScope }),
  answers: (caseId: string) => call<AnswerState>({ kind: "answers", caseId }),
  updateAnswer: (caseId: string, question: string, value: unknown, scope: AnswerScope) =>
    call<{ staleAnswers: string[] }>({ kind: "updateAnswer", caseId, question, value, scope }),
  draft: (caseId: string) => call<DraftView>({ kind: "draft", caseId }),
  enterValue: (input: {
    caseId: string;
    personId: string;
    role: "registered" | "partner" | "household";
    fieldKey: string;
    amountAgorot: string;
  }) => call<{ candidateId: string; revision: number }>({ kind: "enterValue", ...input }),
  reviewValue: (input: {
    caseId: string;
    candidateId: string;
    decision: "approved" | "rejected";
    expectedRevision: number;
  }) => call<{ value: { state: string } }>({ kind: "reviewValue", ...input }),
  recordDocumentOnHand: (input: {
    caseId: string;
    documentKind: string;
    personId: string | null;
    documentTaxYear: number | null;
    issuerId: string | null;
  }) => call<{ value: { documentId: string } }>({ kind: "recordDocumentOnHand", ...input }),
  importDocument: (input: {
    caseId: string;
    documentKind: string;
    personId: string | null;
    documentTaxYear: number | null;
    issuerId: string | null;
  }) =>
    call<{
      cancelled: boolean;
      documentId?: string;
      alreadyPresent?: boolean;
      extractability?: "text" | "scan" | "mixed";
      readyForApproval?: { sourceCode: string; fieldKey: string | null; amount: string; label: string; raw: string; column: string; page: number }[];
      needsDecision?: { sourceCode: string; fieldKey: string | null; amount: string; label: string; raw: string; column: string; page: number; reason?: string }[];
    }>({ kind: "importDocument", ...input }),
  copySheet: (caseId: string) => call<CopySheetRow[]>({ kind: "copySheet", caseId }),
  exportDraft: (caseId: string) => call<{ cancelled: boolean; path?: string }>({ kind: "exportDraft", caseId }),
  openGovernmentLink: (url: string) => call<{ opened: boolean }>({ kind: "openGovernmentLink", url }),
  auditTrail: (caseId: string) =>
    call<{ revision: number; action: string; entityId: string; previousState: string | null; nextState: string | null }[]>({
      kind: "auditTrail",
      caseId,
    }),
};

/** Formats an agorot string for display. Presentation only, never arithmetic. */
export function formatAgorot(amount: AmountString): string {
  if (amount === null || amount === "") return "";
  const negative = amount.startsWith("-");
  const digits = negative ? amount.slice(1) : amount;
  const padded = digits.padStart(3, "0");
  const whole = padded.slice(0, -2);
  const frac = padded.slice(-2);
  const grouped = Number(whole).toLocaleString("he-IL");
  return `${negative ? "־" : ""}${grouped}${frac === "00" ? "" : `.${frac}`} ש״ח`;
}
