/**
 * Income taxed at its own flat rate, and the section 125D relief on interest.
 *
 * Section D of the form holds a dozen income lines, each with a rate printed
 * next to it: 15% on some interest, 25% on dividends, 35% on an unlawful
 * provident withdrawal, and so on. The tax on each is simply the rate times
 * the amount, added to the tax on the bracket ladder. Every rate here was
 * confirmed against the official simulator, which added exactly that share.
 *
 * Interest from deposits and savings plans carries relief under section 125D.
 * The low-income branch is computed; the age branch, which applies only to
 * someone born in 1948 or earlier, blocks.
 */
import {
  ZERO,
  agorot,
  applyBps,
  applyBpsSum,
  bps,
  blocked,
  computed,
  min,
  toExactString,
  type Agorot,
  type Bps,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import type { YearPack } from "@tax/rules-data";

/** One line of fixed-rate income, as the draft hands it over. */
export type FixedRateAmount = {
  /** The logical field key, for the trace. */
  fieldKey: string;
  label: string;
  amount: Agorot;
  rateBps: Bps;
  /** Interest from a deposit or savings plan, eligible for section 125D. */
  depositInterest: boolean;
};

export type FixedRateResult = {
  tax: Agorot;
  /** How much interest section 125D took out of charge. */
  interestRelief: Agorot;
};

export type InterestReliefInput = {
  /** Income other than the fixed-rate lines, which crowds out the relief. */
  otherIncome: Agorot;
  birthYear: number | null;
  /** Married, which raises the age deduction of section 125D(c). */
  married: boolean;
};

export function fixedRateTax(
  amounts: readonly FixedRateAmount[],
  relief125Input: InterestReliefInput,
  pack: YearPack,
): RuleResult<FixedRateResult> {
  const present = amounts.filter((a) => a.amount > ZERO);
  if (present.length === 0) return computed({ tax: ZERO, interestRelief: ZERO }, []);

  const relief = interestRelief125(present, relief125Input, pack);
  if (relief.kind === "blocked") return relief;

  // The relief comes off the interest lines, cheapest rate last so the
  // taxpayer keeps the most expensive shekels exempt.
  let left = relief.value;
  const parts: [Agorot, Bps][] = [];
  const trace: TraceStep[] = [];
  const order = [...present].sort((a, b) => b.rateBps - a.rateBps);
  for (const line of order) {
    let charged = line.amount;
    if (line.depositInterest && left > ZERO) {
      const used = min(charged, left);
      charged = (charged - used) as Agorot;
      left = (left - used) as Agorot;
    }
    if (charged <= ZERO) continue;
    parts.push([charged, line.rateBps]);
    trace.push({
      key: `fixedRate.${line.fieldKey}`,
      label: line.label,
      detail: `${toExactString(charged)} × ${line.rateBps / 100}%`,
      amount: null,
    });
  }
  const tax = applyBpsSum(parts);
  if (relief.value > ZERO) {
    trace.push({
      key: "fixedRate.interestRelief125",
      label: "הקלה על ריבית לפי סעיף 125ד",
      detail: toExactString(relief.value),
      amount: relief.value,
    });
  }
  trace.push({
    key: "fixedRate.tax",
    label: "מס על הכנסות בשיעורים מיוחדים",
    detail: toExactString(tax),
    amount: tax,
  });
  return computed({ tax, interestRelief: relief.value }, trace);
}

/**
 * Section 125D(b): the deduction for a taxpayer of modest means. It is the
 * year's amount, reduced shekel for shekel by whatever the taxpayer's total
 * income exceeds the favoured ceiling by, and never more than the interest
 * itself. Verified against the simulator at five points, including the two
 * ends where it is capped by the interest and where it runs out entirely.
 */
function interestRelief125(
  present: readonly FixedRateAmount[],
  input: InterestReliefInput,
  pack: YearPack,
): RuleResult<Agorot> {
  const { otherIncome, birthYear, married } = input;
  const rules = pack.interestRelief125;
  const depositInterest = present
    .filter((a) => a.depositInterest)
    .reduce((sum, a) => (sum + a.amount) as Agorot, ZERO);
  if (depositInterest <= ZERO) return computed(ZERO, []);

  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["interestRelief125"], rules.note);
  }
  if (birthYear === null) {
    return blocked(
      "missingInput",
      ["person.birthDate"],
      "ההקלה על ריבית תלויה בשנת הלידה, מפני שלמי שנולד מוקדם מספיק חל ענף אחר של הסעיף",
    );
  }
  const totalIncome = (otherIncome + present.reduce((sum, a) => (sum + a.amount) as Agorot, ZERO)) as Agorot;
  const ceiling = agorot(rules.ceiling125dA);
  const excess = totalIncome > ceiling ? ((totalIncome - ceiling) as Agorot) : ZERO;
  const allowance = agorot(rules.lowIncomeDeduction125dB);
  let relief = allowance > excess ? ((allowance - excess) as Agorot) : ZERO;

  // The age branch adds two more pieces on top of the low-income one.
  if (birthYear <= rules.ageBranchBornUpToYear) {
    if (rules.ageBranchStatus !== "verified") {
      return blocked("ruleUnverified", ["interestRelief125.ageBranch"], rules.note);
    }
    const ageDeduction = agorot(
      married ? rules.ageDeductionCouple125dC2 : rules.ageDeductionIndividual125dC1,
    );
    // Section 125E: a share of whatever the taxpayer's other income leaves
    // unused of the qualifying-pension ceiling. This is why the relief falls
    // as the salary rises even when the interest does not change.
    const pensionCeiling = (agorot(pack.pensionExemption.monthlyQualifyingCeiling) * 12n) as Agorot;
    const unused = pensionCeiling > otherIncome ? ((pensionCeiling - otherIncome) as Agorot) : ZERO;
    const exempt125e = applyBps(min(depositInterest, unused), bps(rules.exemptionRate125eBps));
    relief = (relief + ageDeduction + exempt125e) as Agorot;
  }
  return computed(min(depositInterest, relief), []);
}
