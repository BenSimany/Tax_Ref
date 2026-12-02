/**
 * The document list, derived from the answers (spec 2.3).
 *
 * There is no hand-maintained list on any screen: the questionnaire declares
 * which documents each answer makes necessary, and this module turns that into
 * what is required, what is attached, and what is still missing.
 */
import { DOCUMENT_KIND_LABELS, type DocumentKind, type DocumentState } from "@tax/core-model";
import {
  evaluateCondition,
  type Answers,
  type Question,
  type Questionnaire,
} from "@tax/questionnaire";

export type RequirementStatus = "missing" | "attached" | "needsReview" | "superseded";

export type Requirement = {
  kind: DocumentKind;
  label: string;
  /** Which answers made this document necessary. */
  becauseOf: { questionKey: string; prompt: string }[];
  /** One of the kinds in `alternatives` satisfies the requirement. */
  alternatives: DocumentKind[];
  status: RequirementStatus;
  /** Documents in the case that satisfy it, by id. */
  satisfiedBy: string[];
  /** Per person, when the answer is person-scoped. */
  personId: string | null;
  taxYear: number | null;
};

export type AttachedDocument = {
  id: string;
  kind: DocumentKind;
  state: DocumentState;
  personId: string | null;
  taxYear: number | null;
};

function isKind(value: string): value is DocumentKind {
  return value in DOCUMENT_KIND_LABELS;
}

/**
 * Whether an answer makes its documents necessary. "no" and false do not; an
 * unknown answer does, because the document is how the unknown gets settled.
 */
function answerRequires(answer: unknown): boolean {
  if (answer === undefined || answer === null) return false;
  if (answer === "no" || answer === false) return false;
  if (Array.isArray(answer)) return answer.length > 0;
  if (typeof answer === "number") return answer > 0;
  return true;
}

export type RequirementOptions = {
  /** When set, requirements are reported per tax year. */
  taxYear?: number;
  /** Person the questionnaire answers belong to. */
  personId?: string | null;
};

/**
 * The documents the answers call for.
 *
 * A question that lists several kinds is treated as "any one of these will do",
 * which is how the form's own list reads: a discharge certificate OR a letter
 * confirming the end of service, an immigration certificate OR a returning
 * resident certificate.
 */
export function requiredDocuments(
  graph: Questionnaire,
  answers: Answers,
  attached: readonly AttachedDocument[],
  options: RequirementOptions = {},
): Requirement[] {
  const groups = new Map<string, { kinds: DocumentKind[]; becauseOf: Requirement["becauseOf"] }>();

  for (const question of graph.questions) {
    const kinds = (question.requiresDocuments ?? []).filter(isKind);
    if (kinds.length === 0) continue;
    const visible = question.showIf === undefined || evaluateCondition(question.showIf, answers);
    if (!visible) continue;
    if (!answerRequires(answers[question.key])) continue;

    // Group by the set of acceptable kinds, so alternatives stay together and
    // two questions asking for the same document produce one requirement.
    const groupKey = [...kinds].sort().join("|");
    const existing = groups.get(groupKey);
    const because = { questionKey: question.key, prompt: question.prompt };
    if (existing) existing.becauseOf.push(because);
    else groups.set(groupKey, { kinds, becauseOf: [because] });
  }

  const out: Requirement[] = [];
  for (const { kinds, becauseOf } of groups.values()) {
    const primary = kinds[0]!;
    const matches = attached.filter(
      (doc) =>
        kinds.includes(doc.kind) &&
        (options.taxYear === undefined || doc.taxYear === null || doc.taxYear === options.taxYear),
    );
    const live = matches.filter((d) => d.state !== "rejected" && d.state !== "superseded");
    const approved = live.filter((d) => d.state === "approved");

    let status: RequirementStatus;
    if (live.length === 0) status = matches.length > 0 ? "superseded" : "missing";
    else if (approved.length > 0) status = "attached";
    else status = "needsReview";

    out.push({
      kind: primary,
      label: kinds.map((k) => DOCUMENT_KIND_LABELS[k]).join(" או "),
      becauseOf,
      alternatives: kinds.slice(1),
      status,
      satisfiedBy: live.map((d) => d.id),
      personId: options.personId ?? null,
      taxYear: options.taxYear ?? null,
    });
  }
  return out;
}

/** Requirements that stop the draft being presented as complete. */
export function blockingRequirements(requirements: readonly Requirement[]): Requirement[] {
  return requirements.filter((r) => r.status === "missing" || r.status === "superseded");
}

/** A short Hebrew summary for the documents screen. */
export function requirementsSummary(requirements: readonly Requirement[]): string {
  const missing = requirements.filter((r) => r.status === "missing").length;
  const review = requirements.filter((r) => r.status === "needsReview").length;
  const attached = requirements.filter((r) => r.status === "attached").length;
  if (requirements.length === 0) return "אין מסמכים נדרשים לפי התשובות עד כה";
  const parts = [`${attached} מאושרים`];
  if (review > 0) parts.push(`${review} ממתינים לבדיקה`);
  if (missing > 0) parts.push(`${missing} חסרים`);
  return parts.join(", ");
}

/**
 * Documents attached to the case that no answer calls for any more.
 *
 * Not an error: the user may have attached something before changing an answer.
 * It is surfaced so the attachment can be removed or its assignment corrected,
 * rather than quietly contributing to the draft.
 */
export function unexpectedDocuments(
  requirements: readonly Requirement[],
  attached: readonly AttachedDocument[],
): AttachedDocument[] {
  const wanted = new Set(requirements.flatMap((r) => [r.kind, ...r.alternatives]));
  return attached.filter(
    (doc) => doc.state !== "rejected" && doc.state !== "superseded" && !wanted.has(doc.kind),
  );
}

export function questionsRequiring(graph: Questionnaire, kind: DocumentKind): Question[] {
  return graph.questions.filter((q) => (q.requiresDocuments ?? []).includes(kind));
}
