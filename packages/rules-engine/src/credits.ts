/**
 * Credits against tax: donations, industrial shifts, life insurance, pension.
 *
 * Donations and shifts are fully specified by the pack and are computed.
 * The section 45A credits share one allowance between three payments, and the
 * allowance itself changes once the taxpayer becomes a "favoured member"; the
 * whole model was pinned against the official simulator (spec 14.7).
 */
import {
  ZERO,
  agorot,
  applyBps,
  applyBpsForMonths,
  applyBpsSum,
  bps,
  blocked,
  computed,
  min,
  toExactString,
  type Agorot,
  type Bps,
  type RuleResult,
} from "@tax/core-model";
import type { CreditRate, YearPack } from "@tax/rules-data";
import { isRuleVerified } from "@tax/rules-data";

const PENSION_AND_INSURANCE_RULE = "creditRates.insuranceAndPension";

/**
 * Section 46 donations credit.
 *
 * Below the year's minimum there is no credit at all. Above it, the credit is
 * the rate applied to the donation, capped by the lower of the year's maximum
 * and a share of taxable income.
 */
export function donationCredit(
  donated: Agorot,
  taxableIncome: Agorot,
  pack: YearPack,
): RuleResult<Agorot> {
  if (!isRuleVerified(pack, "creditRates.donations")) {
    return blocked("ruleUnverified", ["creditRates.donations"]);
  }
  const rate: CreditRate = pack.creditRates.donations;
  if (donated <= ZERO) return computed(ZERO, []);

  const minimum = rate.min ?? null;
  if (minimum !== null && donated < minimum) {
    return computed(ZERO, [
      {
        key: "credit.donations.belowMinimum",
        label: "תרומות",
        detail: `הסכום ${toExactString(donated)} נמוך מהסכום המינימלי המזכה ${toExactString(minimum)}`,
        amount: ZERO,
      },
    ]);
  }

  const shareCap = rate.incomeShareCapBps === undefined ? null : applyBps(taxableIncome, rate.incomeShareCapBps);
  let cap = rate.max ?? null;
  if (shareCap !== null) cap = cap === null ? shareCap : min(cap, shareCap);

  const eligible = cap === null ? donated : min(donated, cap);
  const credit = applyBps(eligible, rate.bps);
  return computed(credit, [
    {
      key: "credit.donations",
      label: "זיכוי בעד תרומות",
      detail:
        `${toExactString(eligible)} × ${rate.bps / 100}%` +
        (cap !== null && eligible < donated ? ` (הוגבל לתקרה ${toExactString(cap)})` : ""),
      amount: credit,
    },
  ]);
}

/**
 * Section 10 industrial shift work credit: a rate on the shift income, capped
 * both by an income ceiling and by a maximum credit.
 */
export function industrialShiftsCredit(shiftIncome: Agorot, pack: YearPack): RuleResult<Agorot> {
  if (!isRuleVerified(pack, "creditRates.industrialShifts")) {
    return blocked("ruleUnverified", ["creditRates.industrialShifts"]);
  }
  const rate = pack.creditRates.industrialShifts;
  if (shiftIncome <= ZERO) return computed(ZERO, []);

  const ceiling = rate.incomeCeiling ?? null;
  const eligible = ceiling === null ? shiftIncome : min(shiftIncome, ceiling);
  let credit = applyBps(eligible, rate.bps);
  const maxCredit = rate.maxCredit ?? null;
  if (maxCredit !== null) credit = min(credit, maxCredit);

  return computed(credit, [
    {
      key: "credit.industrialShifts",
      label: "זיכוי בעד עבודה במשמרות",
      detail:
        `${toExactString(eligible)} × ${rate.bps / 100}%` +
        (maxCredit !== null ? ` (תקרת זיכוי ${toExactString(maxCredit)})` : ""),
      amount: credit,
    },
  ]);
}

/**
 * Section 45A: the credit for life insurance, survivors' pension and pension
 * contributions as a salaried member. The three share one allowance.
 *
 * The allowance is a share of eligible income, and it SWITCHES when the
 * taxpayer contributes at least the "favoured member" minimum of section
 * 47(a)(7): from 7% of the employment ceiling to 5% of the larger 45A(e)(2)
 * ceiling. Because the second can be smaller than the first, paying more into
 * a pension can reduce the credit. That is the law, not an error, and it is
 * the reason this rule took a verified oracle rather than a reading to settle.
 *
 * Inside the allowance the payments are recognised by credit rate, highest
 * first: pension and survivors at 35%, then life insurance at 25%. Life and
 * survivors additionally share a 5% sub-allowance, and survivors alone are
 * limited to 1.5%. No cap is ever below the 45A(d) minimum saving amount.
 */
export type InsuranceAndPensionPayments = {
  /** Fields 036/081, the risk component only. */
  lifeInsuranceRisk: Agorot;
  /** Fields 140/240. */
  survivorsPension: Agorot;
  /** Fields 045/086, contributions to a pension fund as a salaried member. */
  pensionEmployeeMember: Agorot;
};

export type InsuranceAndPensionBreakdown = {
  credit: Agorot;
  /** True when the favoured-member branch applied, which the user should see. */
  favouredMember: boolean;
};

export function insuranceAndPensionCredit(
  payments: InsuranceAndPensionPayments,
  eligibleIncome: Agorot,
  pack: YearPack,
): RuleResult<InsuranceAndPensionBreakdown> {
  if (!isRuleVerified(pack, PENSION_AND_INSURANCE_RULE)) {
    return blocked("ruleUnverified", [PENSION_AND_INSURANCE_RULE]);
  }
  const rules = pack.creditRates.insuranceAndPension;
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", [PENSION_AND_INSURANCE_RULE], rules.note);
  }

  const employmentCeiling = ceilingOf(pack, "eligibleIncomeEmploymentOnly47a1_1");
  const favouredCeiling = ceilingOf(pack, "insuranceAndBenefits45aE2");
  if (employmentCeiling === null || favouredCeiling === null) {
    return blocked(
      "ruleUnverified",
      ["ceilings.eligibleIncomeEmploymentOnly47a1_1", "ceilings.insuranceAndBenefits45aE2"],
      `תקרות ההכנסה המזכה לשנת ${pack.taxYear} אינן בחבילה`,
    );
  }

  const { lifeInsuranceRisk, survivorsPension, pensionEmployeeMember } = payments;
  if (lifeInsuranceRisk <= ZERO && survivorsPension <= ZERO && pensionEmployeeMember <= ZERO) {
    return computed({ credit: ZERO, favouredMember: false }, []);
  }

  const minimum = agorot(rules.minimumSaving);
  const favouredMember = pensionEmployeeMember >= agorot(rules.favouredMemberMinimum);
  const employmentBase = min(eligibleIncome, employmentCeiling);
  const byShare = favouredMember
    ? applyBps(min(eligibleIncome, favouredCeiling), bps(rules.favouredOverallShareBps))
    : applyBps(employmentBase, bps(rules.overallShareBps));

  // Section 45A(d), the minimum saving amount, is not a floor under each cap:
  // it REPLACES the percentage computation when the overall share comes to
  // less. Below that point the sub-allowances stop binding altogether, which
  // is what the simulator does and what separates a small salary from a large
  // one here.
  const floored = byShare < minimum;
  const overall = floored ? minimum : byShare;
  const insuranceCap = floored ? minimum : applyBps(employmentBase, bps(rules.insuranceShareBps));
  const survivorsCap = floored ? minimum : applyBps(employmentBase, bps(rules.survivorsShareBps));

  // Highest credit rate first, which is both what the law intends and what the
  // official simulator does.
  const allowedPension = min(pensionEmployeeMember, overall);
  let left = (overall - allowedPension) as Agorot;
  const allowedSurvivors = min(survivorsPension, min(survivorsCap, min(insuranceCap, left)));
  left = (left - allowedSurvivors) as Agorot;
  const allowedLife = min(lifeInsuranceRisk, min((insuranceCap - allowedSurvivors) as Agorot, left));

  const parts: [string, Agorot, CreditRate][] = [
    ["קצבה כעמית שכיר", allowedPension, pack.creditRates.pensionEmployeeMember],
    ["ביטוח קצבת שאירים", allowedSurvivors, pack.creditRates.survivorsPension],
    ["ביטוח חיים, מרכיב הריסק", allowedLife, pack.creditRates.lifeInsuranceRisk],
  ];
  // The three parts are summed before the division, not after.
  const scaled: [Agorot, Bps][] = [];
  const trace = [];
  for (const [label, allowed, rate] of parts) {
    if (allowed <= ZERO) continue;
    scaled.push([allowed, bps(rate.bps)]);
    trace.push({
      key: "credit.insuranceAndPension",
      label,
      detail: `${toExactString(allowed)} × ${rate.bps / 100}%`,
      amount: applyBps(allowed, rate.bps),
    });
  }
  const credit = applyBpsSum(scaled);
  if (favouredMember) {
    trace.push({
      key: "credit.insuranceAndPension.favouredMember",
      label: "עמית מוטב",
      detail:
        `ההפקדה הגיעה לסכום העמית המוטב, ולכן הסכום המוכר הוא ` +
        `${rules.favouredOverallShareBps / 100}% מההכנסה המזכה ולא ${rules.overallShareBps / 100}%`,
      amount: null,
    });
  }
  return computed({ credit, favouredMember }, trace);
}

function ceilingOf(pack: YearPack, key: string): Agorot | null {
  const value = (pack.ceilings as Record<string, unknown>)[key];
  return typeof value === "number" ? agorot(value) : null;
}

export { PENSION_AND_INSURANCE_RULE };

/**
 * Section 11: the discount for living in a favoured settlement.
 *
 * It reaches the tax as a CREDIT, not as a lower rate: the settlement's rate
 * applied to income from personal exertion up to the settlement's own ceiling,
 * prorated by the months lived there, and never more than the whole gross tax.
 *
 * Verified against the official simulator in eight scenarios, which also
 * settled two things that a reading would not: the months reduce the INCOME
 * and not the ceiling, and income that is not from personal exertion stays out
 * of the base while still raising the cap.
 */
export type SettlementEntitlement = {
  name: string;
  discountBps: Bps;
  incomeCeiling: Agorot;
  /** Months of the tax year lived in the settlement, 1 to 12. */
  months: number;
};

/**
 * Section 11 again, for a resident of Eilat. Same shape as the settlement
 * discount, but the base is the income actually produced in Eilat, which the
 * form keeps in its own field, and both the rate and the ceiling come from the
 * year pack rather than from a settlement row.
 */
export function eilatCredit(
  incomeInEilat: Agorot,
  grossTax: Agorot,
  months: number,
  pack: YearPack,
): RuleResult<Agorot> {
  if (incomeInEilat <= ZERO) return computed(ZERO, []);
  const ceiling = ceilingOf(pack, "eilatResidentIncome");
  const rate = (pack.ceilings as Record<string, unknown>)["eilatResidentRateBps"];
  if (ceiling === null || typeof rate !== "number") {
    return blocked(
      "ruleUnverified",
      ["eilatResident.ceiling"],
      `תקרת ההנחה לתושב אילת לשנת ${pack.taxYear} אינה בחבילה`,
    );
  }
  return settlementCredit(
    incomeInEilat,
    grossTax,
    { name: "אילת", discountBps: bps(rate), incomeCeiling: ceiling, months },
    pack,
  );
}

export function settlementCredit(
  personalExertionIncome: Agorot,
  grossTax: Agorot,
  entitlement: SettlementEntitlement | null,
  pack: YearPack,
): RuleResult<Agorot> {
  if (entitlement === null) return computed(ZERO, []);
  const rules = pack.settlements.computation;
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["settlements.computation"], rules.note);
  }
  if (!Number.isInteger(entitlement.months) || entitlement.months < 1 || entitlement.months > rules.monthsInYear) {
    return blocked(
      "ambiguousInput",
      ["settlement.months"],
      `מספר חודשי המגורים ביישוב הוא בין 1 ל-${rules.monthsInYear}`,
    );
  }
  const base = min(personalExertionIncome, entitlement.incomeCeiling);
  const full = applyBpsForMonths(base, entitlement.discountBps, entitlement.months);
  const credit = min(full, grossTax);
  return computed(credit, [
    {
      key: "credit.settlement",
      label: `זיכוי יישוב מוטב, ${entitlement.name}`,
      detail:
        `${toExactString(base)} × ${entitlement.discountBps / 100}% × ` +
        `${entitlement.months}/${rules.monthsInYear}` +
        (credit < full ? ` (הוגבל למס ברוטו ${toExactString(grossTax)})` : ""),
      amount: credit,
    },
  ]);
}

/**
 * Section 44: the credit for keeping a relative in an institution.
 *
 * A share of whatever the expense exceeds a floor, and the floor is a share of
 * the taxpayer's OWN taxable income. The official booklet works it through:
 * income 80,000, paid 14,000, floor 12.5% of 80,000 which is 10,000, so 35% of
 * the 4,000 above the floor, which is 1,400.
 *
 * It is conditional on the income of the disabled person and their spouse
 * staying under the year's amount, which is a fact about someone else, so a
 * case that does not state it blocks rather than assuming the condition is met.
 */
export type InstitutionCareInput = {
  /** What was paid to the institution in the tax year, codes 132/232. */
  paid: Agorot;
  /** The income of the person with the disability, and their spouse. */
  disabledPersonIncome: Agorot | null;
  /** Whether that person has a spouse, which picks the ceiling. */
  disabledPersonHasSpouse: boolean;
};

export function institutionCareCredit(
  input: InstitutionCareInput,
  taxableIncome: Agorot,
  pack: YearPack,
): RuleResult<Agorot> {
  if (input.paid <= ZERO) return computed(ZERO, []);
  const rules = pack.creditRates.relativeInInstitution;
  if (rules.status !== "verified") {
    return blocked(
      "ruleUnverified",
      ["institutionCredit"],
      `תקרת ההכנסה של בעל המוגבלות לשנת ${pack.taxYear} אינה בחבילת הכללים של אותה שנה`,
    );
  }
  const ceiling = ceilingOf(
    pack,
    input.disabledPersonHasSpouse ? "relativeInInstitutionCouple" : "relativeInInstitutionIndividual",
  );
  if (ceiling === null) {
    return blocked("ruleUnverified", ["institutionCredit"], rules.note);
  }
  if (input.disabledPersonIncome === null) {
    return blocked(
      "missingInput",
      ["institutionCare.disabledPersonIncome"],
      "הזיכוי מותנה בכך שהכנסות בעל המוגבלות ובן זוגו לא עלו על תקרת השנה, ולכן נדרש הסכום",
    );
  }
  if (input.disabledPersonIncome > ceiling) {
    return computed(ZERO, [
      {
        key: "credit.institutionCare.overCeiling",
        label: "זיכוי בעד החזקת בן משפחה במוסד",
        detail:
          `הכנסות בעל המוגגבלות ${toExactString(input.disabledPersonIncome)} עולות על ` +
          `תקרת השנה ${toExactString(ceiling)}, ולכן אין זיכוי`,
        amount: ZERO,
      },
    ]);
  }

  const floor = applyBps(taxableIncome, bps(rules.incomeFloorShareBps));
  if (input.paid <= floor) {
    return computed(ZERO, [
      {
        key: "credit.institutionCare.underFloor",
        label: "זיכוי בעד החזקת בן משפחה במוסד",
        detail: `ההוצאה אינה עולה על הרצפה ${toExactString(floor)}`,
        amount: ZERO,
      },
    ]);
  }
  const above = (input.paid - floor) as Agorot;
  const credit = applyBps(above, bps(rules.bps));
  return computed(credit, [
    {
      key: "credit.institutionCare",
      label: "זיכוי בעד החזקת בן משפחה במוסד",
      detail:
        `${toExactString(input.paid)} פחות רצפה של ${rules.incomeFloorShareBps / 100}% ` +
        `מההכנסה החייבת (${toExactString(floor)}), כפול ${rules.bps / 100}%`,
      amount: credit,
    },
  ]);
}
