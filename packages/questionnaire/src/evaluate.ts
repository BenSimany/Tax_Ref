/**
 * The evaluator: which questions are visible, what is still unanswered, which
 * routes are closed, and which field keys are in scope (spec 4).
 *
 * Pure. The UI calls this and renders the result.
 */
import type { Condition, Question, Questionnaire, Ref } from "./schema.js";

export type AnswerValue = string | number | boolean | null | readonly string[] | Record<string, unknown> | readonly Record<string, unknown>[];
export type Answers = Readonly<Record<string, AnswerValue | undefined>>;

function resolve(ref: Ref, answers: Answers): unknown {
  return "answer" in ref ? answers[ref.answer] : ref.const;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  return a === b;
}

export function evaluateCondition(condition: Condition, answers: Answers): boolean {
  if ("eq" in condition) return sameValue(resolve(condition.eq[0], answers), resolve(condition.eq[1], answers));
  if ("ne" in condition) return !sameValue(resolve(condition.ne[0], answers), resolve(condition.ne[1], answers));
  if ("in" in condition) {
    const needle = resolve(condition.in[0], answers);
    const haystack = resolve(condition.in[1], answers);
    return Array.isArray(haystack) && haystack.some((x) => sameValue(x, needle));
  }
  if ("truthy" in condition) {
    const value = resolve(condition.truthy, answers);
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== null && value !== false && value !== "" && value !== 0;
  }
  if ("all" in condition) return condition.all.every((c) => evaluateCondition(c, answers));
  if ("any" in condition) return condition.any.some((c) => evaluateCondition(c, answers));
  return !evaluateCondition(condition.not, answers);
}

export type Stage = "questionnaire" | "submission";

function stageOf(question: Question): Stage {
  return question.stage ?? "questionnaire";
}

/** Questions that should be on screen, in order. */
export function visibleQuestions(
  graph: Questionnaire,
  answers: Answers,
  stage: Stage = "questionnaire",
): Question[] {
  return graph.questions.filter(
    (q) => stageOf(q) === stage && (q.showIf === undefined || evaluateCondition(q.showIf, answers)),
  );
}

/** The next question with no answer, or null when the stage is complete. */
export function nextQuestion(
  graph: Questionnaire,
  answers: Answers,
  stage: Stage = "questionnaire",
): Question | null {
  return visibleQuestions(graph, answers, stage).find((q) => answers[q.key] === undefined) ?? null;
}

export function unansweredQuestions(
  graph: Questionnaire,
  answers: Answers,
  stage: Stage = "questionnaire",
): Question[] {
  return visibleQuestions(graph, answers, stage).filter((q) => answers[q.key] === undefined);
}

export type RouteBlock = {
  questionKey: string;
  prompt: string;
  route: "form135" | "estimate";
  answer: AnswerValue;
  alternative: string | null;
  /** True when the answer was "unknown" rather than a positive. */
  becauseUnknown: boolean;
};

/**
 * Routes closed by the answers.
 *
 * A positive answer closes the route. So does "unknown": the spec is explicit
 * that an unknown answer stops the case being marked ready, because proceeding
 * on a guess is the failure this tool exists to avoid.
 */
export function routeBlocks(graph: Questionnaire, answers: Answers): RouteBlock[] {
  const blocks: RouteBlock[] = [];
  for (const question of visibleQuestions(graph, answers, "questionnaire")) {
    if (!question.blocksRoute) continue;
    const answer = answers[question.key];
    if (answer === undefined) continue;
    const positive = answer === "yes" || answer === true;
    const unknown = answer === "unknown";
    if (!positive && !unknown) continue;
    for (const route of question.blocksRoute) {
      blocks.push({
        questionKey: question.key,
        prompt: question.prompt,
        route,
        answer,
        alternative: question.alternative ?? null,
        becauseUnknown: unknown,
      });
    }
  }
  return blocks;
}

export type Eligibility = {
  /** "eligible" only when every screening question is answered and none closes the route. */
  screening: "pending" | "blocked" | "eligible";
  blocks: RouteBlock[];
  /** Forms the user needs instead, e.g. 1301 or 134. */
  alternatives: string[];
  unanswered: string[];
};

export function eligibility(graph: Questionnaire, answers: Answers): Eligibility {
  const blocks = routeBlocks(graph, answers).filter((b) => b.route === "form135");
  const screeningSection = graph.sections.find((s) => s.key === "screening");
  const screeningKeys = new Set(screeningSection?.questions ?? []);
  const unanswered = visibleQuestions(graph, answers, "questionnaire")
    .filter((q) => screeningKeys.has(q.key) && answers[q.key] === undefined)
    .map((q) => q.key);

  const screening = blocks.length > 0 ? "blocked" : unanswered.length > 0 ? "pending" : "eligible";
  return {
    screening,
    blocks,
    alternatives: [...new Set(blocks.map((b) => b.alternative).filter((a): a is string => a !== null))],
    unanswered,
  };
}

/** Whether the estimate is allowed at all by the answers, before any calculation. */
export function estimateAllowed(graph: Questionnaire, answers: Answers): { allowed: boolean; blocks: RouteBlock[] } {
  const blocks = routeBlocks(graph, answers);
  return { allowed: blocks.length === 0, blocks };
}

/** Field keys the answers bring into scope. */
export function fieldsInScope(graph: Questionnaire, answers: Answers): Set<string> {
  const out = new Set<string>();
  for (const question of graph.questions) {
    if (!question.opensFields) continue;
    const visible = question.showIf === undefined || evaluateCondition(question.showIf, answers);
    if (!visible) continue;
    const answer = answers[question.key];
    if (answer === undefined || answer === "no" || answer === false) continue;
    for (const key of question.opensFields) out.add(key);
  }
  return out;
}

/**
 * Field keys a visible question explicitly excluded, by being answered "no".
 *
 * This is narrower than "not in scope": a field nobody has been asked about yet
 * is simply pending, while a field the user said does not apply is irrelevant
 * and must leave the active summary (spec 3.2).
 */
export function fieldsExplicitlyExcluded(graph: Questionnaire, answers: Answers): Set<string> {
  const excluded = new Set<string>();
  const opened = fieldsInScope(graph, answers);
  for (const question of graph.questions) {
    if (!question.opensFields) continue;
    const visible = question.showIf === undefined || evaluateCondition(question.showIf, answers);
    if (!visible) continue;
    const answer = answers[question.key];
    if (answer !== "no" && answer !== false) continue;
    for (const key of question.opensFields) {
      // Another question may still open the same field with a positive answer.
      if (!opened.has(key)) excluded.add(key);
    }
  }
  return excluded;
}

/**
 * Field keys that WERE in scope under the old answers and are not any more.
 *
 * Changing an answer has to take the values it opened out of the active summary
 * rather than leave them contributing (spec 4, and the product spec's screen 5).
 */
export function fieldsLeavingScope(
  graph: Questionnaire,
  before: Answers,
  after: Answers,
): Set<string> {
  const was = fieldsInScope(graph, before);
  const now = fieldsInScope(graph, after);
  return new Set([...was].filter((key) => !now.has(key)));
}

/**
 * Questions whose answers are no longer meaningful after a change, because the
 * condition that showed them stopped holding. Their answers must be revisited.
 */
export function questionsLeavingScope(
  graph: Questionnaire,
  before: Answers,
  after: Answers,
): string[] {
  const wasVisible = new Set(visibleQuestions(graph, before).map((q) => q.key));
  const isVisible = new Set(visibleQuestions(graph, after).map((q) => q.key));
  return [...wasVisible].filter((key) => !isVisible.has(key) && after[key] !== undefined);
}
