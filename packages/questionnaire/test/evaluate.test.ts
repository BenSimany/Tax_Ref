import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertQuestionnaireInvariants,
  eligibility,
  estimateAllowed,
  evaluateCondition,
  fieldsInScope,
  fieldsLeavingScope,
  loadQuestionnaire,
  nextQuestion,
  parseQuestionnaire,
  QuestionnaireError,
  questionsLeavingScope,
  routeBlocks,
  unansweredQuestions,
  visibleQuestions,
  type Answers,
} from "@tax/questionnaire";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/questionnaire", import.meta.url)));
const graph = loadQuestionnaire("v1", DATA_ROOT);

/** Every screening question answered "no", which is the common case. */
const cleanScreening: Answers = Object.fromEntries(
  graph.sections.find((s) => s.key === "screening")!.questions.map((k) => [k, "no"]),
);

describe("the shipped graph", () => {
  it("loads and passes its invariants", () => {
    expect(graph.questions.length).toBeGreaterThan(40);
    expect(() => assertQuestionnaireInvariants(graph)).not.toThrow();
  });

  it("asks every screening item the form's header lists", () => {
    const keys = graph.questions.map((q) => q.key);
    for (const key of [
      "screen.businessIncome",
      "screen.foreignIncome",
      "screen.controllingShareholder",
      "screen.nonTradedCapitalGain",
      "screen.severanceSpread8c",
      "screen.kibbutzMember",
      "screen.trustIncome",
    ]) {
      expect(keys).toContain(key);
    }
  });

  it("collects the bank details in the submission stage, after the calculation", () => {
    const bank = graph.questions.find((q) => q.key === "bank.details")!;
    expect(bank.stage).toBe("submission");
    expect(visibleQuestions(graph, {}, "questionnaire").map((q) => q.key)).not.toContain("bank.details");
    expect(visibleQuestions(graph, {}, "submission").map((q) => q.key)).toEqual(["bank.details"]);
  });
});

describe("the condition grammar", () => {
  const answers: Answers = { a: "yes", b: "married", c: [], n: 3 };

  it("compares values", () => {
    expect(evaluateCondition({ eq: [{ answer: "a" }, { const: "yes" }] }, answers)).toBe(true);
    expect(evaluateCondition({ ne: [{ answer: "b" }, { const: "married" }] }, answers)).toBe(false);
  });

  it("tests membership", () => {
    expect(evaluateCondition({ in: [{ answer: "b" }, { const: ["married", "divorced"] }] }, answers)).toBe(true);
    expect(evaluateCondition({ in: [{ answer: "b" }, { const: ["single"] }] }, answers)).toBe(false);
  });

  it("treats an empty list and a missing answer as not truthy", () => {
    expect(evaluateCondition({ truthy: { answer: "c" } }, answers)).toBe(false);
    expect(evaluateCondition({ truthy: { answer: "missing" } }, answers)).toBe(false);
    expect(evaluateCondition({ truthy: { answer: "n" } }, answers)).toBe(true);
  });

  it("combines conditions", () => {
    expect(
      evaluateCondition(
        { all: [{ eq: [{ answer: "a" }, { const: "yes" }] }, { not: { truthy: { answer: "c" } } }] },
        answers,
      ),
    ).toBe(true);
    expect(evaluateCondition({ any: [{ truthy: { answer: "c" } }, { truthy: { answer: "n" } }] }, answers)).toBe(true);
  });
});

describe("visibility and ordering", () => {
  it("hides a follow-up until its parent answer calls for it", () => {
    const keys = (answers: Answers) => visibleQuestions(graph, answers).map((q) => q.key);
    expect(keys({})).not.toContain("socialInsurance.channel");
    expect(keys({ "socialInsurance.any": "yes" })).toContain("socialInsurance.channel");
    expect(keys({ "socialInsurance.any": "no" })).not.toContain("socialInsurance.channel");
  });

  it("hides the study-years question for a doctorate, where it does not apply", () => {
    const base = { "studies.any": "yes" };
    expect(visibleQuestions(graph, { ...base, "studies.kind": "bachelor" }).map((q) => q.key)).toContain(
      "studies.years",
    );
    expect(
      visibleQuestions(graph, { ...base, "studies.kind": "doctorMedicine" }).map((q) => q.key),
    ).not.toContain("studies.years");
  });

  it("asks the single-parent question only to someone not married", () => {
    expect(
      visibleQuestions(graph, { "person.maritalStatus": "divorced" }).map((q) => q.key),
    ).toContain("singleParent.any");
    expect(
      visibleQuestions(graph, { "person.maritalStatus": "married" }).map((q) => q.key),
    ).not.toContain("singleParent.any");
  });

  it("walks to the next unanswered question", () => {
    expect(nextQuestion(graph, {})!.key).toBe("screen.businessIncome");
    expect(nextQuestion(graph, cleanScreening)!.key).toBe("report.scope");
    expect(unansweredQuestions(graph, cleanScreening).length).toBeGreaterThan(0);
  });
});

describe("eligibility for form 135", () => {
  it("is pending until the screening is answered", () => {
    expect(eligibility(graph, {}).screening).toBe("pending");
    expect(eligibility(graph, {}).unanswered.length).toBeGreaterThan(0);
  });

  it("is eligible when nothing in the screening applies", () => {
    const result = eligibility(graph, cleanScreening);
    expect(result.screening).toBe("eligible");
    expect(result.blocks).toEqual([]);
  });

  it("is blocked by a positive answer, and names the alternative form", () => {
    const result = eligibility(graph, { ...cleanScreening, "screen.businessIncome": "yes" });
    expect(result.screening).toBe("blocked");
    expect(result.alternatives).toEqual(["1301"]);
    expect(result.blocks[0]!.prompt).toContain("עסק");
  });

  it("is blocked by an unknown answer too, and says that is why", () => {
    const result = eligibility(graph, { ...cleanScreening, "screen.foreignIncome": "unknown" });
    expect(result.screening).toBe("blocked");
    expect(result.blocks[0]!.becauseUnknown).toBe(true);
  });

  it("is blocked when excess contributions from several employers need form 134", () => {
    const answers = { ...cleanScreening, "pension.any": "yes", "pension.multipleEmployers": "yes" };
    const result = eligibility(graph, answers);
    expect(result.screening).toBe("blocked");
    expect(result.alternatives).toEqual(["134"]);
  });

  it("is blocked when carried-forward donations need form 1301", () => {
    const answers = { ...cleanScreening, "donations.any": "yes", "donations.carriedForward": "yes" };
    expect(eligibility(graph, answers).alternatives).toEqual(["1301"]);
  });

  it("is not blocked by residential rent, which the form itself handles", () => {
    const answers = { ...cleanScreening, "residentialRent.any": "yes" };
    expect(eligibility(graph, answers).screening).toBe("eligible");
  });
});

describe("what blocks the estimate but not the draft", () => {
  it("no longer blocks the estimate for a discharged soldier", () => {
    // Section 39A was verified against the official simulator, so this route
    // now computes instead of refusing.
    const result = estimateAllowed(graph, { ...cleanScreening, "service.any": "yes" });
    expect(result.allowed).toBe(true);
  });

  it("no longer blocks the estimate for a favoured settlement", () => {
    // Section 11 was verified against the official simulator: the discount is
    // a credit on income from personal exertion, prorated by the months.
    expect(estimateAllowed(graph, { ...cleanScreening, "settlement.any": "yes" }).allowed).toBe(true);
  });

  it("blocks the estimate for a disability", () => {
    for (const key of ["disability.any"]) {
      const result = estimateAllowed(graph, { ...cleanScreening, [key]: "yes" });
      expect(result.allowed, key).toBe(false);
      expect(result.blocks.some((b) => b.route === "estimate")).toBe(true);
      // The case is still eligible for form 135: only the estimate is blocked.
      expect(eligibility(graph, { ...cleanScreening, [key]: "yes" }).screening).toBe("eligible");
    }
  });

  it("allows the estimate when none of those apply", () => {
    expect(estimateAllowed(graph, cleanScreening).allowed).toBe(true);
  });
});

describe("fields coming into and out of scope", () => {
  it("opens the salary fields once the number of employers is given", () => {
    const scope = fieldsInScope(graph, { "employers.count": 2 });
    expect(scope.has("salary")).toBe(true);
    expect(scope.has("withheldSalaryTax")).toBe(true);
  });

  it("does not open a field for a no answer", () => {
    expect(fieldsInScope(graph, { "donations.any": "no" }).has("donations")).toBe(false);
    expect(fieldsInScope(graph, { "donations.any": "yes" }).has("donations")).toBe(true);
  });

  it("does not open a field whose question is hidden", () => {
    // socialInsurance.channel opens the two receipt fields, but only when the
    // parent question was answered yes.
    const hidden = fieldsInScope(graph, { "socialInsurance.channel": "direct" });
    expect(hidden.has("socialInsuranceDirect")).toBe(false);
    const shown = fieldsInScope(graph, {
      "socialInsurance.any": "yes",
      "socialInsurance.channel": "direct",
    });
    expect(shown.has("socialInsuranceDirect")).toBe(true);
  });

  it("reports the fields that leave scope when an answer changes", () => {
    const before = { "donations.any": "yes", "capitalMarket.any": "yes" };
    const after = { "donations.any": "no", "capitalMarket.any": "yes" };
    const leaving = fieldsLeavingScope(graph, before, after);
    expect([...leaving]).toEqual(["donations"]);
    // The capital-market fields stay in scope.
    expect(leaving.has("capitalSalesTurnover")).toBe(false);
  });

  it("reports answers that stopped being meaningful after a change", () => {
    const before = { "studies.any": "yes", "studies.kind": "bachelor", "studies.years": 3 };
    const after = { ...before, "studies.any": "no" };
    const stale = questionsLeavingScope(graph, before, after);
    expect(stale).toContain("studies.kind");
    expect(stale).toContain("studies.years");
  });
});

describe("graph invariants", () => {
  const base = () => JSON.parse(JSON.stringify(graph)) as any;

  it("rejects a condition that names a question asked later", () => {
    const bad = base();
    bad.questions[0].showIf = { eq: [{ answer: bad.questions[5].key }, { const: "yes" }] };
    expect(() => parseQuestionnaire(bad)).toThrow(QuestionnaireError);
  });

  it("rejects a condition that names a question that does not exist", () => {
    const bad = base();
    bad.questions[3].showIf = { truthy: { answer: "no.such.question" } };
    expect(() => parseQuestionnaire(bad)).toThrow(QuestionnaireError);
  });

  it("rejects a route block with no alternative form", () => {
    const bad = base();
    const q = bad.questions.find((x: any) => x.key === "screen.businessIncome");
    delete q.alternative;
    expect(() => parseQuestionnaire(bad)).toThrow(QuestionnaireError);
  });

  it("rejects a choice question with no options", () => {
    const bad = base();
    const q = bad.questions.find((x: any) => x.kind === "single");
    delete q.options;
    expect(() => parseQuestionnaire(bad)).toThrow(QuestionnaireError);
  });

  it("rejects a question that is in no section", () => {
    const bad = base();
    bad.sections = bad.sections.map((s: any) => ({ ...s, questions: s.questions.slice(1) }));
    expect(() => parseQuestionnaire(bad)).toThrow(QuestionnaireError);
  });
});
