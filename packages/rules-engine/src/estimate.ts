/**
 * The estimate (spec 1.3 and 7.3).
 *
 * Composes the rules and enforces the discipline: if any rule the estimate
 * touches is blocked, the whole estimate is blocked, with the list of what is
 * needed. There is no partial bottom line and no silent default.
 */
import {
  ZERO,
  add,
  applyTwelfthPoints,
  atLeastZero,
  blocked,
  computed,
  isBlocked,
  isHalfShekel,
  sub,
  toExactString,
  type Agorot,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import type { YearPack } from "@tax/rules-data";
import { grossTax, stackedNonPersonalExertionTax, surtax } from "./brackets.js";
import { creditPointsFor, type CreditPointInput } from "./credit-points.js";
import {
  donationCredit,
  industrialShiftsCredit,
  insuranceAndPensionCredit,
  eilatCredit,
  institutionCareCredit,
  settlementCredit,
  type InsuranceAndPensionPayments,
  type InstitutionCareInput,
  type SettlementEntitlement,
} from "./credits.js";
import { fixedRateTax, type FixedRateAmount } from "./fixed-rate.js";
import {
  capitalGainsOnSecurities,
  securitiesLossAgainstInterest,
  type CapitalGainsInput,
} from "./capital-gains.js";

/** One spouse's own income, credits and entitlements. */
export type PersonEstimateInput = {
  role: "registered" | "partner";
  /** Salary and other personal-exertion income, codes 158/172 and 194/196/250/270. */
  personalExertionIncome: Agorot;
  /** Codes 068/069. Taxed as income, and also earns the shift credit. */
  industrialShiftIncome: Agorot;
  /** Codes 037/237. */
  donations: Agorot;
  /** Codes 036/081, 140/240 and 045/086, which share one section 45A allowance. */
  insuranceAndPension: InsuranceAndPensionPayments;
  /** Codes 132/232: keeping a relative in an institution. */
  institutionCare: InstitutionCareInput;
  /** Set when this spouse lived in a favoured settlement. */
  settlement: SettlementEntitlement | null;
  /** Income produced in Eilat, code 139/183, and the months lived there. */
  eilat: { incomeInEilat: Agorot; months: number } | null;
  creditPoints: CreditPointInput;
};

export type EstimateInput = {
  taxYear: number;
  /**
   * One entry for a single filer, two for a couple. Section 66 taxes each
   * spouse SEPARATELY on income from personal exertion: each walks their own
   * bracket ladder with their own credit points, and only then are the two
   * amounts added. The official simulator does the same.
   */
  people: readonly PersonEstimateInput[];
  /** Married, which raises the age deduction of section 125D(c). */
  married: boolean;
  /**
   * Income at regular rates that is not from personal exertion, code 167 and,
   * in years that have it, 059. Section 121(b) puts it on its own ladder,
   * stacked above the personal-exertion income of the spouse who earns more.
   */
  nonPersonalExertionIncome: Agorot;
  /** Income taxed at its own flat rate, section D of the form. */
  fixedRateIncome: readonly FixedRateAmount[];
  /** Income from capital sources, for the 2025 surtax addition. */
  capitalSourceIncome: Agorot;
  /** Annex C, form 1322: the gain from traded securities and its offsets. */
  capitalGains: CapitalGainsInput;
  /** Code 042 plus 043 and 040 where they apply. A household total. */
  taxWithheld: Agorot;
  /** Set when the case has values the engine was told to treat as out of scope. */
  outOfScopeFieldKeys: readonly string[];
};

export type PersonEstimate = {
  role: "registered" | "partner";
  taxableIncome: Agorot;
  grossTax: Agorot;
  creditPointsValue: Agorot;
  otherCredits: Agorot;
  taxAfterCredits: Agorot;
};

export type Estimate = {
  taxableIncome: Agorot;
  grossTax: Agorot;
  creditPointsValue: Agorot;
  otherCredits: Agorot;
  taxAfterCredits: Agorot;
  withheld: Agorot;
  /** Positive = refund due to the taxpayer. Negative = balance to pay. */
  balance: Agorot;
  direction: "refund" | "payment" | "nil";
  /** True when display rounding hits the half shekel, which is not yet verified. */
  displayRoundingUnverified: boolean;
  /** The same figures per spouse, which is how the tax is actually built. */
  people: readonly PersonEstimate[];
};

/**
 * The household income that is not tied to one spouse goes to the one with the
 * larger personal-exertion income. That is what the Ordinance says for income
 * that is not from personal exertion, and the official simulator was asked
 * both ways round and attached it to the larger earner each time.
 */
function primaryIndexOf(people: readonly PersonEstimateInput[]): number {
  let best = 0;
  for (const [index, person] of people.entries()) {
    const income = add(person.personalExertionIncome, person.industrialShiftIncome);
    const chosen = people[best]!;
    const bestIncome = add(chosen.personalExertionIncome, chosen.industrialShiftIncome);
    if (income > bestIncome) best = index;
  }
  return best;
}

export function computeEstimate(input: EstimateInput, pack: YearPack): RuleResult<Estimate> {
  if (input.taxYear !== pack.taxYear) {
    return blocked("yearNotSupported", ["taxYear"], `חבילת הכללים היא לשנת ${pack.taxYear}`);
  }
  if (input.people.length === 0 || input.people.length > 2) {
    return blocked("ambiguousInput", ["people"], "האומדן מחשב נישום אחד או שני בני זוג");
  }
  if (input.outOfScopeFieldKeys.length > 0) {
    return blocked(
      "outOfScope",
      input.outOfScopeFieldKeys,
      "התיק מכיל נתונים שהחישוב בגרסה הזו אינו מכסה. הטיוטה זמינה, האומדן חסום.",
    );
  }

  const trace: TraceStep[] = [];

  // Annex C runs once for the household, before the spouses, because what is
  // left of a securities loss comes off the interest and dividends and so
  // changes the tax the larger earner is charged.
  const capital = capitalGainsOnSecurities(input.capitalGains, pack);
  if (isBlocked(capital)) return capital;
  trace.push(...capital.trace);

  const relief = securitiesLossAgainstInterest(
    capital.value.unusedCurrentYearLoss,
    input.fixedRateIncome.map((line) => ({
      key: line.fieldKey,
      amount: line.amount,
      rateBps: line.rateBps,
    })),
    pack,
  );
  if (isBlocked(relief)) return relief;
  trace.push(...relief.trace);
  const fixedRateAfterOffset = input.fixedRateIncome.map((line) => {
    const used = relief.value.relieved.get(line.fieldKey);
    return used === undefined ? line : { ...line, amount: (line.amount - used) as Agorot };
  });

  const primary = primaryIndexOf(input.people);
  const people: PersonEstimate[] = [];
  let totalTaxable = ZERO;
  let totalGross = ZERO;
  let totalPointsValue = ZERO;
  let totalOtherCredits = ZERO;
  let totalAfterCredits = ZERO;

  for (const [index, person] of input.people.entries()) {
    const isPrimary = index === primary;
    const label =
      input.people.length === 1 ? "" : person.role === "registered" ? " (בן הזוג הרשום)" : " (בן או בת הזוג)";

    const taxableIncome = add(person.personalExertionIncome, person.industrialShiftIncome);
    trace.push({
      key: `income.taxable.${person.role}`,
      label: `הכנסה חייבת מיגיעה אישית${label}`,
      detail: toExactString(taxableIncome),
      amount: taxableIncome,
    });

    const gross = grossTax(taxableIncome, "personalExertion", pack);
    if (isBlocked(gross)) return gross;
    trace.push(...gross.trace);

    // The household's other income rides on the larger earner.
    const nonPersonalIncome = isPrimary ? input.nonPersonalExertionIncome : ZERO;
    const nonPersonal = stackedNonPersonalExertionTax(taxableIncome, nonPersonalIncome, pack);
    if (isBlocked(nonPersonal)) return nonPersonal;
    trace.push(...nonPersonal.trace);

    const fixedRate = isPrimary
      ? fixedRateTax(
          fixedRateAfterOffset,
          {
            otherIncome: add(taxableIncome, nonPersonalIncome),
            birthYear: person.creditPoints.birthYear,
            married: input.married,
          },
          pack,
        )
      : computed({ tax: ZERO, interestRelief: ZERO }, []);
    if (isBlocked(fixedRate)) return fixedRate;
    trace.push(...fixedRate.trace);

    const extra = surtax(add(taxableIncome, nonPersonalIncome), input.capitalSourceIncome, pack);
    if (isBlocked(extra)) return extra;

    // The capital-gains tax is the household's and is charged once, on the
    // larger earner, the same way the household's other income is.
    const personGross = add(
      add(add(gross.value, nonPersonal.value), add(fixedRate.value.tax, extra.value)),
      isPrimary ? capital.value.tax : ZERO,
    );
    trace.push({
      key: `tax.gross.${person.role}`,
      label: `מס לפני זיכויים${label}`,
      detail: toExactString(personGross),
      amount: personGross,
    });

    const points = creditPointsFor(person.creditPoints, pack);
    if (isBlocked(points)) return points;
    trace.push(...points.trace);
    const pointsValue = applyTwelfthPoints(pack.creditPoint.annual, points.value.twelfths);
    trace.push({
      key: `credit.points.${person.role}`,
      label: `זיכוי בעד נקודות זיכוי${label}`,
      detail: `${points.value.points} × ${toExactString(pack.creditPoint.annual)}`,
      amount: pointsValue,
    });

    const shifts = industrialShiftsCredit(person.industrialShiftIncome, pack);
    if (isBlocked(shifts)) return shifts;
    trace.push(...shifts.trace);

    const donation = donationCredit(person.donations, taxableIncome, pack);
    if (isBlocked(donation)) return donation;
    trace.push(...donation.trace);

    // Section 45A takes the SAME eligible income the tax is computed on,
    // because in this route every shekel of it is from personal exertion.
    const insurance = insuranceAndPensionCredit(person.insuranceAndPension, taxableIncome, pack);
    if (isBlocked(insurance)) return insurance;
    trace.push(...insurance.trace);

    const institution = institutionCareCredit(person.institutionCare, taxableIncome, pack);
    if (isBlocked(institution)) return institution;
    trace.push(...institution.trace);

    const settlement = settlementCredit(taxableIncome, personGross, person.settlement, pack);
    if (isBlocked(settlement)) return settlement;
    trace.push(...settlement.trace);

    const eilat =
      person.eilat === null
        ? computed(ZERO, [])
        : eilatCredit(person.eilat.incomeInEilat, personGross, person.eilat.months, pack);
    if (isBlocked(eilat)) return eilat;
    trace.push(...eilat.trace);

    const otherCredits = add(
      add(add(shifts.value, donation.value), insurance.value.credit),
      add(add(settlement.value, eilat.value), institution.value),
    );
    // Each spouse's tax is floored at zero on its own: one spouse's unused
    // credits do not reduce the other's tax.
    const taxAfterCredits = atLeastZero(sub(personGross, add(pointsValue, otherCredits)));

    people.push({
      role: person.role,
      taxableIncome,
      grossTax: personGross,
      creditPointsValue: pointsValue,
      otherCredits,
      taxAfterCredits,
    });
    totalTaxable = add(totalTaxable, add(taxableIncome, nonPersonalIncome));
    totalGross = add(totalGross, personGross);
    totalPointsValue = add(totalPointsValue, pointsValue);
    totalOtherCredits = add(totalOtherCredits, otherCredits);
    totalAfterCredits = add(totalAfterCredits, taxAfterCredits);
  }

  trace.push({
    key: "tax.afterCredits",
    label: "מס לאחר זיכויים",
    detail: `${toExactString(totalGross)} פחות ${toExactString(add(totalPointsValue, totalOtherCredits))}`,
    amount: totalAfterCredits,
  });

  const balance = sub(input.taxWithheld, totalAfterCredits);
  trace.push({
    key: "balance",
    label: balance > ZERO ? "יתרה לטובת הנישום" : balance < ZERO ? "יתרה לתשלום" : "אין יתרה",
    detail: `${toExactString(input.taxWithheld)} פחות ${toExactString(totalAfterCredits)}`,
    amount: balance,
  });

  return computed(
    {
      taxableIncome: totalTaxable,
      grossTax: totalGross,
      creditPointsValue: totalPointsValue,
      otherCredits: totalOtherCredits,
      taxAfterCredits: totalAfterCredits,
      withheld: input.taxWithheld,
      balance,
      direction: balance > ZERO ? "refund" : balance < ZERO ? "payment" : "nil",
      displayRoundingUnverified:
        isHalfShekel(balance) || isHalfShekel(totalAfterCredits) || isHalfShekel(totalGross),
      people,
    },
    trace,
  );
}

/**
 * A blank credit-point input, so a caller states explicitly what applies rather
 * than relying on defaults.
 */
export function emptyCreditPointInput(taxYear: number): CreditPointInput {
  return {
    taxYear,
    resident: false,
    sex: null,
    birthYear: null,
    children: [],
    singleParentHousehold: false,
    sharesHouseholdWithAnother: false,
    maintainsChildrenNotInCustody: 0,
    paysAlimonyAndRemarried: false,
    dischargedSoldier: null,
    newImmigrant: null,
    degrees: [],
  };
}

/** A blank person, so a caller states explicitly what applies. */
export function emptyPersonEstimateInput(
  taxYear: number,
  role: "registered" | "partner" = "registered",
): PersonEstimateInput {
  return {
    role,
    personalExertionIncome: ZERO,
    industrialShiftIncome: ZERO,
    donations: ZERO,
    insuranceAndPension: { lifeInsuranceRisk: ZERO, survivorsPension: ZERO, pensionEmployeeMember: ZERO },
    institutionCare: { paid: ZERO, disabledPersonIncome: null, disabledPersonHasSpouse: false },
    settlement: null,
    eilat: null,
    creditPoints: emptyCreditPointInput(taxYear),
  };
}

/** A blank estimate input, for the same reason. */
export function emptyEstimateInput(taxYear: number): EstimateInput {
  return {
    taxYear,
    people: [emptyPersonEstimateInput(taxYear)],
    married: false,
    nonPersonalExertionIncome: ZERO,
    fixedRateIncome: [],
    capitalSourceIncome: ZERO,
    capitalGains: {
      buckets: [],
      currentYearLoss: ZERO,
      carriedForwardLoss: ZERO,
      otherLosses: ZERO,
    },
    taxWithheld: ZERO,
    outOfScopeFieldKeys: [],
  };
}
