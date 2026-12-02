/**
 * The questionnaire graph, as a declared structure (spec 4).
 *
 * A screen never branches on an answer in code: it renders what the evaluator
 * says is next, and the conditions live in the data file.
 */
import { z } from "zod";

export const QUESTION_KINDS = [
  "yesNo",
  "yesNoUnknown",
  "single",
  "multi",
  "number",
  "year",
  "yearOrNone",
  "yearMonth",
  "date",
  "money",
  "childList",
  "periodList",
  "bankAccount",
  "localitySearch",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

const zRefSchema = z.union([
  z.object({ answer: z.string().min(1) }).strict(),
  z.object({ const: z.unknown() }).strict(),
]);

/**
 * A value reference inside a condition: either another answer, or a literal.
 * Inferred from the schema so the type and the validation cannot drift.
 */
export type Ref = z.infer<typeof zRefSchema>;

/** The condition grammar. Deliberately small, so it stays checkable. */
export type Condition =
  | { eq: [Ref, Ref] }
  | { ne: [Ref, Ref] }
  | { in: [Ref, Ref] }
  | { truthy: Ref }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

const zRef = zRefSchema;

const zCondition: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ eq: z.tuple([zRef, zRef]) }).strict(),
    z.object({ ne: z.tuple([zRef, zRef]) }).strict(),
    z.object({ in: z.tuple([zRef, zRef]) }).strict(),
    z.object({ truthy: zRef }).strict(),
    z.object({ all: z.array(zCondition) }).strict(),
    z.object({ any: z.array(zCondition) }).strict(),
    z.object({ not: zCondition }).strict(),
  ]),
);

const zOption = z.object({ value: z.string(), label: z.string() });

export const zQuestion = z.object({
  key: z.string().min(1),
  prompt: z.string().min(1),
  kind: z.enum(QUESTION_KINDS),
  options: z.array(zOption).optional(),
  /** Shown only when this condition holds. Absent means always shown. */
  showIf: zCondition.optional(),
  /** Documents this answer makes necessary. */
  requiresDocuments: z.array(z.string()).optional(),
  /** Field keys this answer brings into scope. */
  opensFields: z.array(z.string()).optional(),
  /**
   * Routes a positive or unknown answer closes. "form135" means the case is not
   * eligible for the short report; "estimate" means the draft stands but the
   * estimate is blocked.
   */
  blocksRoute: z.array(z.enum(["form135", "estimate"])).optional(),
  /** The form to use instead, when this answer closes the 135 route. */
  alternative: z.string().optional(),
  /** Collected during submission preparation, after the calculation. */
  stage: z.enum(["questionnaire", "submission"]).optional(),
  note: z.string().optional(),
});
export type Question = z.infer<typeof zQuestion>;

export const zQuestionnaire = z.object({
  schemaVersion: z.literal(1),
  version: z.string().min(1),
  sections: z.array(
    z.object({ key: z.string(), title: z.string(), questions: z.array(z.string()) }),
  ),
  questions: z.array(zQuestion),
  notes: z.array(z.string()).optional(),
});
export type Questionnaire = z.infer<typeof zQuestionnaire>;

export class QuestionnaireError extends Error {}

export function parseQuestionnaire(json: unknown): Questionnaire {
  const result = zQuestionnaire.safeParse(json);
  if (!result.success) {
    throw new QuestionnaireError(
      `invalid questionnaire: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  const graph = result.data;
  assertQuestionnaireInvariants(graph);
  return graph;
}

function refsIn(condition: Condition, out: string[] = []): string[] {
  const pushRef = (ref: Ref) => {
    if ("answer" in ref) out.push(ref.answer);
  };
  if ("eq" in condition || "ne" in condition || "in" in condition) {
    const pair = ("eq" in condition ? condition.eq : "ne" in condition ? condition.ne : condition.in) as [Ref, Ref];
    pair.forEach(pushRef);
  } else if ("truthy" in condition) {
    pushRef(condition.truthy);
  } else if ("all" in condition) {
    condition.all.forEach((c) => refsIn(c, out));
  } else if ("any" in condition) {
    condition.any.forEach((c) => refsIn(c, out));
  } else {
    refsIn(condition.not, out);
  }
  return out;
}

/** Every question a condition names must exist, and must come earlier. */
export function assertQuestionnaireInvariants(graph: Questionnaire): void {
  const order = new Map(graph.questions.map((q, index) => [q.key, index]));
  if (order.size !== graph.questions.length) {
    throw new QuestionnaireError("duplicate question key");
  }
  for (const question of graph.questions) {
    if (question.showIf) {
      for (const ref of refsIn(question.showIf)) {
        const at = order.get(ref);
        if (at === undefined) {
          throw new QuestionnaireError(`"${question.key}" depends on unknown question "${ref}"`);
        }
        if (at >= order.get(question.key)!) {
          throw new QuestionnaireError(
            `"${question.key}" depends on "${ref}", which is not asked before it`,
          );
        }
      }
    }
    if ((question.kind === "single" || question.kind === "multi") && !question.options) {
      throw new QuestionnaireError(`"${question.key}" is a choice question with no options`);
    }
    if (question.blocksRoute?.includes("form135") && !question.alternative) {
      throw new QuestionnaireError(`"${question.key}" closes the 135 route but names no alternative form`);
    }
  }
  for (const section of graph.sections) {
    for (const key of section.questions) {
      if (!order.has(key)) throw new QuestionnaireError(`section "${section.key}" names unknown question "${key}"`);
    }
  }
  const inSections = new Set(graph.sections.flatMap((s) => s.questions));
  for (const question of graph.questions) {
    if (!inSections.has(question.key)) {
      throw new QuestionnaireError(`question "${question.key}" is in no section`);
    }
  }
}

export { refsIn };
