import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { isBlocked, shekels, toExactString } from "@tax/core-model";
import { codeFor } from "@tax/field-catalog";
import { visibleQuestions, type Answers } from "@tax/questionnaire";
import { openSession, SessionError, type Session } from "@tax/usecases";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PATHS = {
  taxDataRoot: join(ROOT, "data", "tax"),
  questionnaireRoot: join(ROOT, "data", "questionnaire"),
  databasePath: ":memory:",
};

let ticks = 0;
let ids = 0;
let session: Session;
let caseId: string;
let personId: string;

/** Every screening question answered "no". */
function cleanScreening(s: Session): Answers {
  const keys = s.graph.sections.find((x) => x.key === "screening")!.questions;
  return Object.fromEntries(keys.map((k) => [k, "no"]));
}

/** The questions actually on screen for the case as it now stands. */
function visibleQuestionKeys(): string[] {
  return visibleQuestions(session.graph, session.answers(caseId)).map((q) => q.key);
}

function answerAll(answers: Answers): void {
  for (const [question, value] of Object.entries(answers)) {
    session.updateAnswer(caseId, { question, value: value as never });
  }
}

/** The salary route: resident man, two employers, nothing else. */
function salaryRoute(): void {
  answerAll(cleanScreening(session));
  answerAll({
    "report.scope": "selfOnly",
    "person.maritalStatus": "single",
    "person.sex": "male",
    "person.residency": "resident",
    "employers.count": 2,
    "children.any": "no",
    "socialInsurance.any": "no",
    "industrialShifts.any": "no",
    "donations.any": "no",
    "lifeInsurance.any": "no",
    "pension.any": "no",
    "retirement.any": "no",
    "capitalMarket.any": "no",
    "studies.any": "no",
    "service.any": "no",
    "settlement.any": "no",
    "immigrant.any": "no",
    "disability.any": "no",
    "disabledChild.any": "no",
    "singleParent.any": "no",
    "residentialRent.any": "no",
  });
}

/** Approves a manually entered value, which is always available (spec 5.3). */
function approve(fieldKey: string, shek: number, role: "registered" | "household" = "registered"): void {
  const entered = session.enterValueManually(caseId, {
    personId,
    role,
    fieldKey,
    amount: shekels(shek) as unknown as bigint,
  });
  session.reviewValue(caseId, {
    candidateId: entered.value.candidateId,
    decision: "approved",
    expectedRevision: entered.revision,
  });
}

it("shares answers across tax years and preserves an explicit annual answer", () => {
  const latest = openSession({ taxYear: 2025, paths: PATHS });
  const prior = openSession({ taxYear: 2024, paths: PATHS });
  const shared: Record<string, string> = { "person.maritalStatus": "divorced" };
  const latestCase = latest.createCase({ sharedAnswers: shared }).value.caseId;
  const priorCase = prior.createCase({ sharedAnswers: shared }).value.caseId;

  latest.updateAnswer(latestCase, { question: "person.maritalStatus", value: "divorced" });
  prior.updateAnswer(priorCase, { question: "singleParent.any", value: "yes" });
  prior.updateAnswer(priorCase, { question: "singleParent.sharedHousehold", value: "yes" });
  prior.updateAnswer(priorCase, { question: "employers.count", value: 2 });
  const before = prior.answers(priorCase);
  shared["person.maritalStatus"] = "married";
  expect(prior.sharedAnswersChanged(priorCase, before)).toEqual(["singleParent.any", "singleParent.sharedHousehold"]);
  expect(prior.answers(priorCase)).toMatchObject({ "person.maritalStatus": "married", "employers.count": 2 });
  expect(prior.answers(priorCase)["singleParent.any"]).toBeUndefined();
  expect(prior.answers(priorCase)["singleParent.sharedHousehold"]).toBeUndefined();
  expect(latest.answers(latestCase)["person.maritalStatus"]).toBe("divorced");
  expect(latest.answers(latestCase)["employers.count"]).toBeUndefined();

  latest.useSharedAnswer(latestCase, "person.maritalStatus");
  expect(latest.answers(latestCase)["person.maritalStatus"]).toBe("married");
});

beforeEach(() => {
  ticks = 0;
  ids = 0;
  session = openSession({
    taxYear: 2025,
    paths: PATHS,
    clock: () => `2026-11-14T09:00:${String(ticks++).padStart(2, "0")}.000Z`,
    newId: () => `id-${++ids}`,
  });
  const created = session.createCase({ reportScope: "selfOnly" });
  caseId = created.value.caseId;
  personId = created.value.personId;
});

describe("the session loads the data for its year", () => {
  it("carries the rule and mapping versions a draft was built against", () => {
    expect(session.ruleVersion).toBe("2025.v2.2026-11-13");
    expect(session.mappingVersion).toBe("135.2025.c1t1.2026-11-13");
  });

  it("refuses a year with no verified pack", () => {
    expect(() => openSession({ taxYear: 2019, paths: PATHS })).toThrow();
  });
});

describe("the draft before anything is answered", () => {
  it("reports the screening as pending and blocks the estimate", () => {
    const draft = session.draft(caseId);
    expect(draft.eligibility.screening).toBe("pending");
    expect(isBlocked(draft.estimate)).toBe(true);
    expect(draft.estimateBlockedBecause.join(" ")).toContain("בדיקת ההתאמה");
  });

  it("asks for no documents yet", () => {
    expect(session.draft(caseId).requirements).toEqual([]);
  });
});

describe("the verified salary route, end to end", () => {
  beforeEach(() => {
    salaryRoute();
  });

  it("becomes eligible for form 135", () => {
    expect(session.draft(caseId).eligibility.screening).toBe("eligible");
  });

  it("asks for form 106 and blocks the estimate while it is missing", () => {
    const draft = session.draft(caseId);
    expect(draft.requirements.map((r) => r.kind)).toContain("form106");
    expect(isBlocked(draft.estimate)).toBe(true);
    expect(draft.estimateBlockedBecause.join(" ")).toContain("מסמכים");
  });

  it("reproduces the simulator once the values are approved", () => {
    approve("salary", 70000);
    approve("salary", 50000);
    approve("withheldSalaryTax", 9000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: "employer-a",
    });

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    expect(toExactString(draft.estimate.value.grossTax)).toBe("13435.20");
    expect(toExactString(draft.estimate.value.creditPointsValue)).toBe("6534.00");
    expect(toExactString(draft.estimate.value.taxAfterCredits)).toBe("6901.20");
    expect(toExactString(draft.estimate.value.balance)).toBe("2098.80");
    expect(draft.estimate.value.direction).toBe("refund");
  });

  it("reproduces the simulator for a discharged soldier", () => {
    // The same scenario was run on the official simulator: salary 120,000,
    // single resident man, discharged 8/2022 after 30 months of service. It
    // returned gross tax 13,435, a resident credit of 6,534, a soldier credit
    // of 3,872 and tax of 3,029, which is what the three numbers below are.
    answerAll({
      "service.any": "yes",
      "service.discharge": { year: 2022, month: 8 },
      "service.months": 30,
    });
    approve("salary", 120000);
    approve("withheldSalaryTax", 20000, "household");
    for (const kind of ["form106", "serviceDischargeProof"] as const) {
      session.recordDocumentOnHand(caseId, { kind, personId, documentTaxYear: 2025, issuerId: null });
    }

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    expect(toExactString(draft.estimate.value.grossTax)).toBe("13435.20");
    // 27 twelfths for residency plus 16 for eight entitled months at a sixth.
    expect(toExactString(draft.estimate.value.creditPointsValue)).toBe("10406.00");
    expect(toExactString(draft.estimate.value.taxAfterCredits)).toBe("3029.20");
    expect(draft.estimate.value.direction).toBe("refund");
  });

  it("reproduces the simulator for life insurance and pension contributions", () => {
    // Same scenario on the official simulator: salary 120,000, 3,000 paid into
    // a pension as a salaried member and uncapped life insurance cover. It
    // returned a 45A credit of 2,337, which is 1,050 on the pension and 25% of
    // what is left of the shared 7% allowance.
    answerAll({ "lifeInsurance.any": "yes", "pension.any": "yes", "pension.multipleEmployers": "no" });
    approve("salary", 120000);
    approve("withheldSalaryTax", 20000, "household");
    approve("employeePensionCredit", 3000);
    approve("lifeInsuranceRisk", 20000);
    for (const kind of ["form106", "lifeInsuranceCert", "pensionContributionCert"] as const) {
      session.recordDocumentOnHand(caseId, { kind, personId, documentTaxYear: 2025, issuerId: null });
    }

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    expect(toExactString(draft.estimate.value.otherCredits)).toBe("2337.00");
  });

  it("charges interest and dividends at their own rates, with the 125D relief", () => {
    // Salary 20,000 and 50,000 of deposit interest at 25%. The simulator took
    // 10,760 out of charge under section 125D and taxed the rest at 25%.
    // The birth year decides which branch of section 125D applies, so the
    // engine refuses without it rather than guessing the common branch.
    answerAll({ "investmentIncome.any": "yes", "person.birthDate": { year: 1980, month: 5 } });
    approve("salary", 20000);
    approve("depositInterest25", 50000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: null,
    });
    session.recordDocumentOnHand(caseId, {
      kind: "form867",
      personId,
      documentTaxYear: 2025,
      issuerId: null,
    });

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    // 10% on the salary plus 25% on 39,240 of interest.
    expect(toExactString(draft.estimate.value.grossTax)).toBe("11810.00");
  });

  it("computes a capital gain from securities, end to end", () => {
    // Annex C of the return: 40,000 of real gain at 25% less a 15,000 loss
    // from the same year, on top of the salary.
    answerAll({
      "capitalMarket.any": "yes",
      // A money answer is in agorot.
      "capitalMarket.gain25": 4_000_000,
      "capitalMarket.currentLoss": 1_500_000,
      "capitalMarket.carriedLoss": 0,
      "capitalMarket.gainOther": "no",
      "capitalMarket.otherLosses": "no",
    });
    approve("salary", 120000);
    approve("withheldSalaryTax", 20000, "household");
    for (const kind of ["form106", "form867", "form1322"] as const) {
      session.recordDocumentOnHand(caseId, { kind, personId, documentTaxYear: 2025, issuerId: null });
    }
    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    expect(toExactString(draft.estimate.value.grossTax)).toBe("19685.20");
  });

  it("refuses a rate column of form 1322 that the questionnaire does not collect", () => {
    answerAll({ "capitalMarket.any": "yes", "capitalMarket.gainOther": "yes" });
    approve("salary", 120000);
    const draft = session.draft(caseId);
    expect(isBlocked(draft.estimate)).toBe(true);
  });

  it("charges each spouse on their own ladder, as section 66 requires", () => {
    // The official simulator was given exactly this: a 200,000 salary for the
    // registered spouse and 100,000 for the partner, with 70,000 withheld. It
    // charged 30,074.00 and 10,635.20 on two ladders, gave each their own
    // credits, and came out at 26,189 of tax after rounding. One ladder over
    // 300,000 would have charged 52,814 and given one set of points.
    answerAll({ "report.scope": "joint", "person.maritalStatus": "married", "partner.sex": "female" });
    approve("salary", 200000);
    approve("salary", 100000, "partner");
    approve("withheldSalaryTax", 70000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: null,
    });

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    const e = draft.estimate.value;
    expect(toExactString(e.grossTax)).toBe("40709.20");
    // 2.25 points for him and 2.75 for her.
    expect(toExactString(e.creditPointsValue)).toBe("14520.00");
    expect(toExactString(e.taxAfterCredits)).toBe("26189.20");
    expect(toExactString(e.balance)).toBe("43810.80");
    // And the breakdown shows the two ladders the tax was actually built from.
    expect(e.people.map((p) => toExactString(p.grossTax))).toEqual(["30074.00", "10635.20"]);
  });

  it("works out the exempt part of a grant paid on leaving work", () => {
    // 150% of a 12,000 last salary is 18,000, above the 13,750 a year of work
    // allows in 2025, so the ceiling binds: 13,750 x 20 years out of 300,000.
    answerAll({
      "retirement.any": "yes",
      "retirement.grant": 30_000_000,
      "retirement.lastSalary": 1_200_000,
      "retirement.yearsOfWork": 20,
      "retirement.onDeath": "no",
      "retirement.spreading": "no",
    });
    const r = session.retirementGrant(caseId);
    if (isBlocked(r)) throw new Error(`blocked: ${r.needs.join(",")}`);
    expect(toExactString(r.value.exempt)).toBe("275000.00");
    expect(toExactString(r.value.taxable)).toBe("25000.00");
  });

  it("sends a grant paid on death to form 1301, with the figures to expect", () => {
    answerAll({
      "retirement.any": "yes",
      "retirement.grant": 30_000_000,
      "retirement.lastSalary": 1_200_000,
      "retirement.yearsOfWork": 20,
      "retirement.onDeath": "yes",
    });

    // The estimate route refuses, and says which form to use instead.
    const asRetirement = session.retirementGrant(caseId);
    expect(isBlocked(asRetirement) && asRetirement.needs).toContain("deathGrant");
    expect(session.draft(caseId).eligibility.alternatives).toContain("1301");

    // But the user still learns what the exempt part is. Two months of 12,000
    // is 24,000, under the 27,520 ceiling, so 24,000 x 20 = 480,000 covers the
    // whole 300,000 grant.
    const guidance = session.deathGrant(caseId);
    if (isBlocked(guidance)) throw new Error(`blocked: ${guidance.needs.join(",")}`);
    expect(toExactString(guidance.value.exempt)).toBe("300000.00");
    expect(toExactString(guidance.value.taxable)).toBe("0.00");
    expect(guidance.value.requiredForm).toBe("1301");
  });

  it("stops asking about 8(c) spreading once the grant was paid on death", () => {
    // The spreading open to survivors runs backwards over six years and is a
    // different question, so asking the 8(c) one here would mislead.
    answerAll({
      "retirement.any": "yes",
      "retirement.grant": 30_000_000,
      "retirement.lastSalary": 1_200_000,
      "retirement.yearsOfWork": 20,
      "retirement.onDeath": "yes",
    });
    const keys = visibleQuestionKeys();
    // Guard against a vacuous pass: the other retirement questions ARE shown.
    expect(keys).toContain("retirement.onDeath");
    expect(keys).not.toContain("retirement.spreading");
  });

  it("refuses the grant once spreading was asked for", () => {
    answerAll({
      "retirement.any": "yes",
      "retirement.grant": 30_000_000,
      "retirement.lastSalary": 1_200_000,
      "retirement.yearsOfWork": 20,
      "retirement.onDeath": "no",
      "retirement.spreading": "yes",
    });
    expect(isBlocked(session.retirementGrant(caseId))).toBe(true);
    // And the case is no longer eligible for form 135 at all.
    expect(session.draft(caseId).eligibility.alternatives).toContain("1301");
  });

  it("sums the two employers into code 158", () => {
    approve("salary", 70000);
    approve("salary", 50000);
    const salary = session.draft(caseId).form135.find((v) => v.code === "158")!;
    expect(salary.state).toBe("approved");
    expect(toExactString(salary.amount!)).toBe("120000.00");
    expect(salary.candidateIds).toHaveLength(2);
  });

  it("produces a copy sheet in form order with the official notes", () => {
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    const rows = session.copySheet(caseId);
    const codes = rows.map((r) => r.code);
    expect(codes.indexOf("277")).toBeLessThan(codes.indexOf("158"));
    expect(codes.indexOf("158")).toBeLessThan(codes.indexOf("042"));
    const salary = rows.find((r) => r.code === "158")!;
    expect(salary.value).toBe("120000.00");
    expect(salary.display).toBe("120,000 ש״ח");
    expect(salary.note).toContain("זהה למספר השדה");
  });

  it("shows a missing value as missing on the sheet rather than as a zero", () => {
    const row = session.copySheet(caseId).find((r) => r.code === "158")!;
    expect(row.value).toBe("");
    expect(row.display).toBe("חסר");
  });

  it("exports the codes, the versions and the warnings", () => {
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: "employer-a",
    });

    const exported = session.jsonExport(caseId);
    expect(exported.taxYear).toBe(2025);
    expect(exported.ruleVersion).toBe("2025.v2.2026-11-13");
    expect(exported.values.find((v) => v.code === "158")!.amount).toBe("120000.00");
    expect(exported.estimate.status).toBe("computed");
    expect(exported.warnings.join(" ")).toContain("צמודה ונושאת ריבית");
  });

  it("keeps the simulator export to the codes the simulator takes", () => {
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    const exported = session.jsonExport(caseId);
    const codes = exported.simulatorValues.map((v) => v.code);
    expect(codes).toContain("158");
    expect(codes).not.toContain("037");
  });

  it("warns plainly when the result is a balance to pay", () => {
    approve("salary", 120000);
    approve("withheldSalaryTax", 1000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: "employer-a",
    });
    const exported = session.jsonExport(caseId);
    expect(exported.estimate.status).toBe("computed");
    expect(exported.warnings.join(" ")).toContain("יתרה לתשלום");
    expect(exported.warnings.join(" ")).toContain("עלולה ליצור חוב");
  });
});

describe("what an answer closes", () => {
  it("refuses to export when the case is not eligible for form 135", () => {
    salaryRoute();
    session.updateAnswer(caseId, { question: "screen.businessIncome", value: "yes" });
    expect(() => session.jsonExport(caseId)).toThrow(SessionError);
  });

  it("names the alternative form instead of guessing", () => {
    salaryRoute();
    session.updateAnswer(caseId, { question: "screen.foreignIncome", value: "unknown" });
    const draft = session.draft(caseId);
    expect(draft.eligibility.alternatives).toEqual(["1301"]);
    expect(isBlocked(draft.estimate) && draft.estimate.reason).toBe("needsForm1301");
  });

  it("computes the settlement discount from the year's own list", () => {
    // Confirmed on the official simulator: a 120,000 salary with an 8% rate
    // for twelve months earns a 9,600 credit, and the months prorate the
    // income rather than the ceiling.
    salaryRoute();
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    answerAll({ "settlement.any": "yes", "settlement.name": "אופקים", "settlement.months": 12 });
    for (const kind of ["form1312A", "form106"] as const) {
      session.recordDocumentOnHand(caseId, { kind, personId, documentTaxYear: 2025, issuerId: null });
    }

    const draft = session.draft(caseId);
    expect(draft.eligibility.screening).toBe("eligible");
    if (isBlocked(draft.estimate)) throw new Error(`blocked: ${draft.estimateBlockedBecause.join("; ")}`);
    // Ofakim is 18% in 2025, on the whole salary since the ceiling is higher.
    expect(toExactString(draft.estimate.value.otherCredits)).toBe("13435.20");
    // The copy sheet still carries the approved values.
    expect(session.copySheet(caseId).find((r) => r.code === "158")!.value).toBe("120000.00");
  });

  it("blocks the estimate when a branch outside the model is opened", () => {
    salaryRoute();
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: "employer-a",
    });
    expect(session.estimateStatus(caseId)).toBe("computed");

    session.updateAnswer(caseId, { question: "retirement.any", value: "yes" });
    const draft = session.draft(caseId);
    expect(isBlocked(draft.estimate)).toBe(true);
    expect(draft.outOfScopeFieldKeys).toContain("taxableRetirement");
  });
});

describe("changing an answer", () => {
  beforeEach(() => {
    salaryRoute();
  });

  it("drops answers that stopped being asked", () => {
    session.updateAnswer(caseId, { question: "studies.any", value: "yes" });
    session.updateAnswer(caseId, { question: "studies.kind", value: "bachelor" });
    session.updateAnswer(caseId, { question: "studies.finishYear", value: 2023 });

    const result = session.updateAnswer(caseId, { question: "studies.any", value: "no" });
    expect(result.value.staleAnswers).toContain("studies.kind");
    expect(session.answers(caseId)["studies.kind"]).toBeUndefined();
  });

  it("takes a field out of the active summary when its answer says it does not apply", () => {
    session.updateAnswer(caseId, { question: "donations.any", value: "yes" });
    approve("donations", 1000);
    expect(session.draft(caseId).form135.find((v) => v.code === "037")!.state).toBe("approved");

    session.updateAnswer(caseId, { question: "donations.any", value: "no" });
    const donation = session.draft(caseId).form135.find((v) => v.code === "037")!;
    expect(donation.state).toBe("irrelevant");
    expect(donation.amount).toBeNull();
    expect(session.draft(caseId).irrelevantFieldKeys).toContain("donations");
  });

  it("applies the donation credit once the answer opens it", () => {
    session.updateAnswer(caseId, { question: "donations.any", value: "yes" });
    approve("salary", 120000);
    approve("withheldSalaryTax", 9000, "household");
    approve("donations", 1000);
    session.recordDocumentOnHand(caseId, {
      kind: "donationReceipt",
      personId,
      documentTaxYear: 2025,
      issuerId: "charity-a",
    });
    session.recordDocumentOnHand(caseId, {
      kind: "form106",
      personId,
      documentTaxYear: 2025,
      issuerId: "employer-a",
    });

    const draft = session.draft(caseId);
    if (isBlocked(draft.estimate)) throw new Error(draft.estimateBlockedBecause.join("; "));
    // 35% of 1,000 on top of the credit points.
    expect(toExactString(draft.estimate.value.otherCredits)).toBe("350.00");
    expect(toExactString(draft.estimate.value.taxAfterCredits)).toBe("6551.20");
  });
});

describe("children", () => {
  /** A single mother with one child, in the one year that has a field catalog. */
  function withChild(birthYear: number): number | null {
    const s = openSession({
      taxYear: 2025,
      paths: PATHS,
      clock: () => "2026-11-14T09:00:00.000Z",
      newId: () => `id-${++ids}`,
    });
    const created = s.createCase({ reportScope: "selfOnly" });
    const id = created.value.caseId;
    const screening = Object.fromEntries(
      s.graph.sections.find((x) => x.key === "screening")!.questions.map((k) => [k, "no"]),
    );
    for (const [question, value] of Object.entries({
      ...screening,
      "report.scope": "selfOnly",
      "person.maritalStatus": "single",
      "person.sex": "female",
      "person.residency": "resident",
      "children.any": "yes",
      "children.list": [{ birthYear, custody: "column1", hasDisability: false }],
    })) {
      s.updateAnswer(id, { question, value: value as never });
    }
    return s.draft(id).creditPoints;
  }

  it("adds the age band for the child to the mother's resident points", () => {
    // Born in the tax year: 2.5 points in 2025.
    expect(withChild(2025)).toBeCloseTo(2.75 + 2.5, 6);
    // Aged one: 4.5 points.
    expect(withChild(2024)).toBeCloseTo(2.75 + 4.5, 6);
    // Aged 18: half a point.
    expect(withChild(2007)).toBeCloseTo(2.75 + 0.5, 6);
    // Past every band: nothing for the child.
    expect(withChild(2000)).toBeCloseTo(2.75, 6);
  });

  it("shows the credit points even while the estimate is blocked", () => {
    // Nothing has been approved, so the estimate is blocked, but the points are
    // often the one number the user came to check.
    expect(withChild(2024)).not.toBeNull();
  });
});

describe("every shipped tax year", () => {
  // 2021 to 2025 all have a verified rule pack, a field catalog read off that
  // year's own official form, and a target map derived from the catalog.
  const YEARS = [2020, 2021, 2022, 2023, 2024, 2025] as const;

  for (const taxYear of YEARS) {
    it(`opens ${taxYear} and draws its field codes from that year's form`, () => {
      const s = openSession({ taxYear, paths: PATHS });
      expect(s.catalog.taxYear).toBe(taxYear);
      expect(s.pack.taxYear).toBe(taxYear);
      // Field 158, salary, is the one code every year shares and every route needs.
      expect(codeFor(s.maps, "form135", "salary", "registered")).toBe("158");
    });
  }

  it("carries field 059, income from house property, only up to 2024", () => {
    // The 2025 form dropped it. Reusing the 2025 catalog for an earlier year
    // would silently lose a whole income line, which is why each year has its own.
    for (const taxYear of YEARS) {
      const s = openSession({ taxYear, paths: PATHS });
      const present = Object.keys(s.catalog.codes).includes("059");
      expect(present, String(taxYear)).toBe(taxYear <= 2024);
    }
  });

  it("carries the recuperation-pay reduction only in 2024 and 2025", () => {
    for (const taxYear of YEARS) {
      const s = openSession({ taxYear, paths: PATHS });
      const present = Object.keys(s.catalog.codes).includes("011");
      expect(present, String(taxYear)).toBe(taxYear >= 2024);
    }
  });

  it("shifts the printed item numbers the way each year's form prints them", () => {
    // Section D item 8 is 167 in 2025 and 059 in the years before it, so 167
    // and everything after it sits one line lower in 2021 to 2024.
    const line = (taxYear: number, code: string) =>
      openSession({ taxYear, paths: PATHS }).catalog.codes[code]!.formLine;
    expect(line(2025, "167")).toBe(8);
    expect(line(2024, "167")).toBe(9);
    expect(line(2023, "167")).toBe(9);
    // From the credit-points section on, the two shifts cancel in 2021 to 2023,
    // because those years also lack the recuperation item at 32.
    expect(line(2025, "020")).toBe(33);
    expect(line(2024, "020")).toBe(34);
    expect(line(2023, "020")).toBe(33);
  });

  it("refuses a year it has no data for, naming the year", () => {
    // No rule pack was verified for 2019, so the year never reaches the catalog.
    expect(() => openSession({ taxYear: 2019, paths: PATHS })).toThrow(/2019/);
  });
});

describe("the audit trail", () => {
  it("records the case being created and every value reviewed", () => {
    salaryRoute();
    approve("salary", 70000);
    const actions = session.auditTrail(caseId).map((e) => e.action);
    expect(actions[0]).toBe("createCase");
    expect(actions).toContain("addCandidate");
    expect(actions).toContain("reviewCandidate");
  });
});
