/**
 * Assembling the draft and the estimate (spec 1.3 and 7.4).
 *
 * This is where the pieces meet: the answers say what is in scope, the store
 * holds the approved values, the catalog maps them to codes, and the engine
 * either computes or blocks. Nothing here does arithmetic of its own.
 */
import {
  blocked,
  isBlocked,
  ZERO,
  add,
  agorot,
  bps,
  type Agorot,
  type BlockReason,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import {
  blockingFieldKeys,
  deriveTargetValues,
  fieldDef,
  type ApprovedValue,
  type DerivedTargetValue,
  type FieldCatalog,
  type TargetMaps,
  type TargetName,
} from "@tax/field-catalog";
import type { SettlementTable, YearPack } from "@tax/rules-data";

import {
  computeEstimate,
  creditPointsFor,
  emptyCreditPointInput,
  emptyEstimateInput,
  type ChildInput,
  type CreditPointInput,
  type DegreeInput,
  type Estimate,
  type EstimateInput,
  type FixedRateAmount,
  type PensionInput,
  type PersonEstimateInput,
  type RetirementGrantInput,
  type SettlementEntitlement,
} from "@tax/rules-engine";
import {
  eligibility,
  estimateAllowed,
  fieldsExplicitlyExcluded,
  fieldsInScope,
  type Answers,
  type Questionnaire,
  type RouteBlock,
} from "@tax/questionnaire";
import {
  blockingRequirements,
  requiredDocuments,
  type AttachedDocument,
  type Requirement,
} from "@tax/doc-requirements";

export type DraftContext = {
  taxYear: number;
  graph: Questionnaire;
  catalog: FieldCatalog;
  maps: TargetMaps;
  pack: YearPack;
  settlements: SettlementTable;
};

export type DraftInput = {
  answers: Answers;
  approved: readonly ApprovedValue[];
  documents: readonly AttachedDocument[];
};

export type Draft = {
  taxYear: number;
  eligibility: ReturnType<typeof eligibility>;
  /** Target values for the printed form, every code in form order. */
  form135: DerivedTargetValue[];
  /** The subset the simulator takes. */
  simulator: DerivedTargetValue[];
  requirements: Requirement[];
  blockingRequirements: Requirement[];
  fieldsInScope: string[];
  /** Field keys an answer said do not apply. */
  irrelevantFieldKeys: string[];
  /** Field keys in scope whose rule is not verified. */
  outOfScopeFieldKeys: string[];
  estimate: RuleResult<Estimate>;
  /** Credit points the answers earn, or null when a rule for them is blocked. */
  creditPoints: number | null;
  /** Why the estimate is blocked, in Hebrew, ready to show. */
  estimateBlockedBecause: string[];
};

function sumFor(values: readonly ApprovedValue[], fieldKey: string): Agorot {
  return values.filter((v) => v.fieldKey === fieldKey).reduce((acc, v) => add(acc, v.amount), ZERO);
}

/** The same, for one spouse only. A household value belongs to neither. */
function sumForRole(
  values: readonly ApprovedValue[],
  fieldKey: string,
  role: "registered" | "partner",
): Agorot {
  return values
    .filter((v) => v.fieldKey === fieldKey && v.role === role)
    .reduce((acc, v) => add(acc, v.amount), ZERO);
}

/**
 * Turns the answers into the credit-point input.
 *
 * Only what the answers actually state is passed on. Where an answer is absent
 * the engine sees null and blocks, rather than this function guessing a default.
 */
export function creditPointInputFromAnswers(answers: Answers, taxYear: number): CreditPointInput {
  const base = emptyCreditPointInput(taxYear);
  const residency = answers["person.residency"];
  const sex = answers["person.sex"];

  const children: ChildInput[] = Array.isArray(answers["children.list"])
    ? (answers["children.list"] as readonly Record<string, unknown>[]).map((child) => ({
        birthYear: Number(child["birthYear"]),
        column: (child["custody"] === "column2" ? "column2" : "column1") as ChildInput["column"],
        hasDisability: child["hasDisability"] === true,
        deferredPointFromBirthYear: child["deferredPointFromBirthYear"] === true,
        deferredPointIntoThisYear: child["deferredPointIntoThisYear"] === true,
      }))
    : [];

  const degrees: DegreeInput[] = [];
  if (answers["studies.any"] === "yes" && answers["studies.kind"] !== undefined) {
    const internship = answers["studies.internshipFinishYear"];
    degrees.push({
      kind: answers["studies.kind"] as DegreeInput["kind"],
      finishYear: Number(answers["studies.finishYear"]),
      studyYears: answers["studies.years"] === undefined ? null : Number(answers["studies.years"]),
      chosenYear: null,
      internshipFinishYear:
        internship === undefined || internship === null || internship === "none" ? null : Number(internship),
      alreadyUsedYears: [],
    });
  }

  const immigrantArrival = answers["immigrant.arrival"] as Record<string, unknown> | undefined;
  const birthDate = answers["person.birthDate"] as Record<string, unknown> | undefined;
  const discharge = answers["service.discharge"] as Record<string, unknown> | undefined;

  return {
    ...base,
    resident: residency === "resident",
    sex: sex === "male" || sex === "female" ? sex : null,
    children,
    singleParentHousehold: answers["singleParent.any"] === "yes",
    sharesHouseholdWithAnother: answers["singleParent.sharedHousehold"] === "yes",
    maintainsChildrenNotInCustody: Number(answers["maintenance.children"] ?? 0),
    paysAlimonyAndRemarried: answers["alimony.any"] === "yes",
    birthYear: birthDate === undefined ? null : Number(birthDate["year"]),
    dischargedSoldier:
      answers["service.any"] === "yes" && discharge !== undefined
        ? {
            dischargeYear: Number(discharge["year"]),
            dischargeMonth: Number(discharge["month"]),
            serviceMonths: Number(answers["service.months"] ?? 0),
          }
        : null,
    newImmigrant:
      answers["immigrant.any"] === "yes" && immigrantArrival !== undefined
        ? {
            arrivalYear: Number(immigrantArrival["year"]),
            arrivalMonth: Number(immigrantArrival["month"]),
          }
        : null,
    degrees,
  };
}

/**
 * The fixed-rate income lines, with the rate taken from the field definition.
 * The rate is a property of the field, so neither this function nor the engine
 * ever matches on a form code.
 */
function fixedRateAmounts(context: DraftContext, approved: readonly ApprovedValue[]): FixedRateAmount[] {
  const seen = new Set(approved.map((v) => v.fieldKey));
  const lines: FixedRateAmount[] = [];
  for (const fieldKey of [...seen].sort()) {
    const def = fieldDef(context.maps, fieldKey);
    if (def.rateBps === undefined) continue;
    const amount = sumFor(approved, fieldKey);
    if (amount <= ZERO) continue;
    lines.push({
      fieldKey,
      label: def.label,
      amount,
      rateBps: def.rateBps as FixedRateAmount["rateBps"],
      depositInterest: def.depositInterest === true,
    });
  }
  return lines;
}

/**
 * Looks the chosen settlement up in the year's table. A name the table does
 * not hold produces null rather than a guess, and the draft then shows the
 * field as missing instead of computing a discount nobody is entitled to.
 */
function settlementFromAnswers(context: DraftContext, answers: Answers): SettlementEntitlement | null {
  if (answers["settlement.any"] !== "yes") return null;
  const name = answers["settlement.name"];
  const months = Number(answers["settlement.months"] ?? 0);
  if (typeof name !== "string" || name.length === 0) return null;
  const row = context.settlements.rows.find((r) => r.name === name);
  if (row === undefined || row.discountBps === null || row.incomeCeiling === null) return null;
  return { name: row.name, discountBps: row.discountBps, incomeCeiling: row.incomeCeiling, months };
}

/**
 * Annex C from the answers. Only the 25% column is read, because that is the
 * one the questionnaire asks for; any other column takes the route out of
 * scope through its own question, which blocks before this is reached.
 */
function capitalGainsFromAnswers(context: DraftContext, answers: Answers): EstimateInput["capitalGains"] {
  // A "money" answer is in agorot, like every other amount that crosses a
  // boundary here. Shekels exist only where something is displayed.
  const money = (key: string): Agorot => agorot(Number(answers[key] ?? 0));
  if (answers["capitalMarket.any"] !== "yes") {
    return { buckets: [], currentYearLoss: ZERO, carriedForwardLoss: ZERO, otherLosses: ZERO };
  }
  return {
    buckets: [
      {
        rateBps: bps(context.pack.capitalGainsSecurities.realGainBps),
        gain: money("capitalMarket.gain25"),
      },
    ],
    currentYearLoss: money("capitalMarket.currentLoss"),
    carriedForwardLoss: money("capitalMarket.carriedLoss"),
    otherLosses: ZERO,
  };
}

/** Builds the section 9(7a) input from the answers the case holds. */
export function retirementGrantFromAnswers(answers: Answers): RetirementGrantInput {
  const money = (key: string): Agorot => agorot(Number(answers[key] ?? 0));
  const received = answers["retirement.any"] === "yes";
  const spreading = answers["retirement.spreading"];
  return {
    grant: received ? money("retirement.grant") : ZERO,
    lastMonthlySalary: money("retirement.lastSalary"),
    yearsOfWork: Number(answers["retirement.yearsOfWork"] ?? 0),
    paidOnDeath: answers["retirement.onDeath"] === "yes",
    spreadingRequested: spreading === "yes" ? true : spreading === "no" ? false : null,
  };
}

/** Builds the section 9A input from the answers the case holds. */
export function pensionInputFromAnswers(answers: Answers, taxYear: number): PensionInput {
  const birthDate = answers["person.birthDate"] as Record<string, unknown> | undefined;
  const sex = answers["person.sex"];
  const received = answers["pension.received"] === "yes";
  const tri = (key: string): boolean | null => {
    const value = answers[key];
    if (value === "yes") return true;
    if (value === "no") return false;
    return null;
  };
  return {
    taxYear,
    grossPension: received ? agorot(Number(answers["pension.gross"] ?? 0)) : ZERO,
    months: Number(answers["pension.months"] ?? 0),
    sex: sex === "male" || sex === "female" ? sex : null,
    birthYear: birthDate === undefined ? null : Number(birthDate["year"]),
    birthMonth: birthDate === undefined ? null : Number(birthDate["month"]),
    earlyRetirementOnDisability: answers["disability.any"] === "yes",
    drewExemptSeveranceGrant: tri("pension.severanceGrant"),
    commutedPension: tri("pension.commuted"),
    hasRecognisedPension: tri("pension.recognised"),
  };
}

/**
 * Field keys that are in scope but whose rule is not verified, which is what
 * the engine is told to treat as out of scope.
 */
export function unverifiedFieldsInScope(context: DraftContext, answers: Answers): string[] {
  const inScope = fieldsInScope(context.graph, answers);
  const blocking = new Set(blockingFieldKeys(context.maps));
  return [...inScope].filter((key) => blocking.has(key)).sort();
}

export function estimateInputFromDraft(
  context: DraftContext,
  input: DraftInput,
): EstimateInput {
  const base = emptyEstimateInput(context.taxYear);
  const roles: ("registered" | "partner")[] =
    input.answers["report.scope"] === "joint" ? ["registered", "partner"] : ["registered"];

  return {
    ...base,
    people: roles.map((role) => personInput(context, input, role)),
    married: input.answers["person.maritalStatus"] === "married",
    taxWithheld: sumFor(input.approved, "withheldSalaryTax"),
    // Codes 167 and, where the year has it, 059: regular rates but not from
    // personal exertion, so section 121(b) stacks them above the salary of
    // whichever spouse earns more.
    nonPersonalExertionIncome: add(
      sumFor(input.approved, "otherRegularRateIncome"),
      sumFor(input.approved, "housePropertyIncome"),
    ),
    fixedRateIncome: fixedRateAmounts(context, input.approved),
    capitalGains: capitalGainsFromAnswers(context, input.answers),
    outOfScopeFieldKeys: unverifiedFieldsInScope(context, input.answers),
  };
}

/**
 * One spouse's side of the estimate. Section 66 taxes each of them separately
 * on income from personal exertion, so every person-scoped field is summed for
 * that role alone and never across the household.
 */
function personInput(
  context: DraftContext,
  input: DraftInput,
  role: "registered" | "partner",
): PersonEstimateInput {
  // Social insurance received as an employee and not in form 106, and received
  // directly, are both personal-exertion income at regular rates. They live in
  // their own codes so nothing is counted twice (spec 6.1).
  const personalExertion = add(
    add(
      sumForRole(input.approved, "salary", role),
      sumForRole(input.approved, "socialInsuranceAsEmployeeNotIn106", role),
    ),
    sumForRole(input.approved, "socialInsuranceDirect", role),
  );
  return {
    role,
    personalExertionIncome: personalExertion,
    industrialShiftIncome: sumForRole(input.approved, "industrialShifts", role),
    donations: sumForRole(input.approved, "donations", role),
    insuranceAndPension: {
      lifeInsuranceRisk: sumForRole(input.approved, "lifeInsuranceRisk", role),
      survivorsPension: sumForRole(input.approved, "survivorsPension", role),
      pensionEmployeeMember: sumForRole(input.approved, "employeePensionCredit", role),
    },
    institutionCare: {
      paid: sumForRole(input.approved, "institutionCare", role),
      disabledPersonIncome:
        input.answers["institutionCare.disabledIncome"] === undefined
          ? null
          : agorot(Number(input.answers["institutionCare.disabledIncome"])),
      disabledPersonHasSpouse: input.answers["institutionCare.disabledHasSpouse"] === "yes",
    },
    settlement: settlementFromAnswers(context, input.answers),
    eilat:
      input.answers["eilat.any"] === "yes"
        ? {
            incomeInEilat: sumForRole(input.approved, "eilatIncome", role),
            months: Number(input.answers["eilat.months"] ?? 0),
          }
        : null,
    creditPoints:
      role === "registered"
        ? creditPointInputFromAnswers(input.answers, context.taxYear)
        : partnerCreditPointInput(input.answers, context.taxYear),
  };
}

/**
 * The second spouse's credit points.
 *
 * Only what the questionnaire actually asks about them: residency and sex, so
 * the resident, travel and woman points. The children are claimed once, in the
 * registered spouse's columns, which is how the form's own table works.
 */
function partnerCreditPointInput(answers: Answers, taxYear: number): CreditPointInput {
  const base = emptyCreditPointInput(taxYear);
  const sex = answers["partner.sex"];
  return {
    ...base,
    resident: answers["person.residency"] === "resident",
    sex: sex === "male" || sex === "female" ? sex : null,
  };
}

const ROUTE_BLOCK_LABELS: Readonly<Record<string, string>> = {
  "disability.any": "פטור לנכה או לעיוור לפי סעיף 9(5) טרם אומת",
};

function describeRouteBlock(block: RouteBlock): string {
  return ROUTE_BLOCK_LABELS[block.questionKey] ?? block.prompt;
}

/** Builds the whole draft. Always succeeds; the estimate inside it may be blocked. */
export function buildDraft(context: DraftContext, input: DraftInput): Draft {
  const scope = [...fieldsInScope(context.graph, input.answers)].sort();
  const requirements = requiredDocuments(context.graph, input.answers, input.documents, {
    taxYear: context.taxYear,
  });
  const missing = blockingRequirements(requirements);
  const screening = eligibility(context.graph, input.answers);
  const outOfScope = unverifiedFieldsInScope(context, input.answers);

  // Required: in scope. Irrelevant: an answer said it does not apply. A field
  // nobody has been asked about yet is neither, and stays pending.
  const irrelevant = [...fieldsExplicitlyExcluded(context.graph, input.answers)].sort();
  const derive = (name: TargetName): DerivedTargetValue[] =>
    deriveTargetValues(context.maps, name, input.approved, {
      requiredFieldKeys: scope,
      irrelevantFieldKeys: irrelevant,
    });

  const form135 = derive("form135");
  const simulator = derive("simulator");

  const estimate = computeDraftEstimate(context, input, { screening, missing, outOfScope });

  // Credit points are shown even when the estimate as a whole is blocked, since
  // they are often the one number the user came to check.
  const points = creditPointsFor(creditPointInputFromAnswers(input.answers, context.taxYear), context.pack);

  const reasons: string[] = [];
  if (isBlocked(estimate)) {
    const routeBlocks = estimateAllowed(context.graph, input.answers).blocks;
    for (const block of routeBlocks) reasons.push(describeRouteBlock(block));
    for (const key of estimate.needs) {
      if (!reasons.some((r) => r.includes(key))) reasons.push(labelForNeed(context, key));
    }
    if (estimate.note) reasons.push(estimate.note);
  }

  return {
    taxYear: context.taxYear,
    eligibility: screening,
    irrelevantFieldKeys: irrelevant,
    form135,
    simulator,
    requirements,
    blockingRequirements: missing,
    fieldsInScope: scope,
    outOfScopeFieldKeys: outOfScope,
    estimate,
    creditPoints: isBlocked(points) ? null : points.value.points,
    estimateBlockedBecause: [...new Set(reasons)],
  };
}

function labelForNeed(context: DraftContext, need: string): string {
  if (need in context.maps.fields) {
    return `${fieldDef(context.maps, need).label} טרם נתמך בחישוב`;
  }
  return need;
}

function computeDraftEstimate(
  context: DraftContext,
  input: DraftInput,
  state: {
    screening: ReturnType<typeof eligibility>;
    missing: readonly Requirement[];
    outOfScope: readonly string[];
  },
): RuleResult<Estimate> {
  // The order of these guards is the order the user should see them in.
  if (state.screening.screening === "blocked") {
    // "134" here is a form number, not a field code, and it comes from the
    // questionnaire's own `alternative` declaration. not a field code.
    const reason: BlockReason = state.screening.alternatives.includes("134") ? "needsForm134" : "needsForm1301";
    return blocked(reason, state.screening.blocks.map((b) => b.questionKey), state.screening.blocks[0]?.prompt);
  }
  if (state.screening.screening === "pending") {
    return blocked("missingInput", state.screening.unanswered, "בדיקת ההתאמה לטופס 135 טרם הושלמה");
  }
  const route = estimateAllowed(context.graph, input.answers);
  if (!route.allowed) {
    return blocked(
      "ruleUnverified",
      route.blocks.map((b) => b.questionKey),
      route.blocks.map(describeRouteBlock).join("; "),
    );
  }
  if (state.missing.length > 0) {
    return blocked(
      "missingInput",
      state.missing.map((r) => r.kind),
      "חסרים מסמכים שנדרשים לפי התשובות",
    );
  }
  return computeEstimate(estimateInputFromDraft(context, input), context.pack);
}

/** The trace of a computed estimate, or an empty list when it is blocked. */
export function estimateTrace(draft: Draft): readonly TraceStep[] {
  return isBlocked(draft.estimate) ? [] : draft.estimate.trace;
}
