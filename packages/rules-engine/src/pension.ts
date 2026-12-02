/**
 * Section 9A: the exemption on a "qualifying pension" (קצבה מזכה).
 *
 * The exemption is a share of the CEILING for the months the pension was
 * received, not a share of the pension, and it is capped by the pension
 * itself. The worked example in the official "דע זכויותיך" booklet makes the
 * difference plain: a pension of 60,000 over seven months of 2025 is exempt up
 * to 57% of 7 x 9,430, which is 37,626 - more than 57% of the pension.
 *
 * Only the plain case is computed here. Drawing an exempt severance grant,
 * commuting part of the pension, or holding a "recognised pension" each change
 * the sum in ways that need the taxpayer's history going back 32 years, and
 * each of them blocks.
 */
import {
  ZERO,
  agorot,
  applyBps,
  blocked,
  bps,
  computed,
  isBlocked,
  min,
  toExactString,
  type Agorot,
  type RuleResult,
} from "@tax/core-model";
import type { YearPack } from "@tax/rules-data";

export type PensionInput = {
  taxYear: number;
  /** The whole pension received in the tax year, before the exemption. */
  grossPension: Agorot;
  /** How many months of the tax year the pension was received for, 1 to 12. */
  months: number;
  sex: "male" | "female" | null;
  birthYear: number | null;
  birthMonth: number | null;
  /** Early retirement on a stable disability of 75% or more also qualifies. */
  earlyRetirementOnDisability: boolean;
  /** Any exempt severance grant drawn in the 32 years before retirement age. */
  drewExemptSeveranceGrant: boolean | null;
  /** Part of the pension commuted into a lump sum. */
  commutedPension: boolean | null;
  /** Holds a "recognised pension", which carries its own extra exemption. */
  hasRecognisedPension: boolean | null;
};

export type PensionExemption = {
  exempt: Agorot;
  taxable: Agorot;
  /** The ceiling the exemption was taken from, for the trace. */
  ceilingForMonths: Agorot;
};

export function qualifyingPensionExemption(
  input: PensionInput,
  pack: YearPack,
): RuleResult<PensionExemption> {
  if (input.taxYear !== pack.taxYear) {
    return blocked("yearNotSupported", ["taxYear"], `חבילת הכללים היא לשנת ${pack.taxYear}`);
  }
  const rules = pack.pensionExemption;
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["pensionExemption"], rules.note);
  }
  if (input.grossPension <= ZERO) {
    return computed({ exempt: ZERO, taxable: ZERO, ceilingForMonths: ZERO }, []);
  }
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 12) {
    return blocked("ambiguousInput", ["pension.months"], "מספר החודשים שבעדם התקבלה הקצבה הוא בין 1 ל-12");
  }

  // Each of these changes the sum, and none of them can be reconstructed from
  // what the form holds.
  for (const [flag, key, why] of [
    [input.drewExemptSeveranceGrant, "pension.severanceGrant",
      "משיכת מענקי פרישה פטורים מקטינה את הפטור על הקצבה לפי נוסחת הקיזוז או נוסחת השילוב, " +
        "שדורשות את היסטוריית המענקים ב-32 השנים שקדמו לגיל הפרישה"],
    [input.commutedPension, "pension.commuted",
      "היוון חלק מהקצבה מקטין את הפטור ביחס שבין הקצבה המזכה של שנת ההיוון לזו של שנת המס"],
    [input.hasRecognisedPension, "pension.recognised",
      "קצבה מוכרת מוסיפה פטור על חלק הקצבה שמקורו בתשלומים שלא זכו להטבה, ודורשת את פירוט הקופה"],
  ] as const) {
    if (flag === null) {
      return blocked("missingInput", [key], why);
    }
    if (flag) {
      return blocked("outOfScope", [key], why);
    }
  }

  const age = retirementAgeReached(input, rules);
  if (isBlocked(age)) return age;
  if (!age.value && !input.earlyRetirementOnDisability) {
    return computed({ exempt: ZERO, taxable: input.grossPension, ceilingForMonths: ZERO }, [
      {
        key: "pension.notAtRetirementAge",
        label: "קצבה",
        detail: "הפטור לפי סעיף 9א מותנה בהגעה לגיל פרישה או בפרישה מוקדמת בשל נכות יציבה",
        amount: null,
      },
    ]);
  }

  const ceilingForMonths = (agorot(rules.monthlyQualifyingCeiling) * BigInt(input.months)) as Agorot;
  const exempt = min(input.grossPension, applyBps(ceilingForMonths, bps(rules.exemptionRateBps)));
  const taxable = (input.grossPension - exempt) as Agorot;
  return computed({ exempt, taxable, ceilingForMonths }, [
    {
      key: "pension.exempt",
      label: "קצבה פטורה לפי סעיף 9א",
      detail: `${rules.exemptionRateBps / 100}% מתוך ${toExactString(ceilingForMonths)} (${input.months} חודשים)`,
      amount: exempt,
    },
    {
      key: "pension.taxable",
      label: "קצבה חייבת, לשדה 258 או 272",
      detail: toExactString(taxable),
      amount: taxable,
    },
  ]);
}

/** Whether the taxpayer reached retirement age by the end of the tax year. */
function retirementAgeReached(
  input: PensionInput,
  rules: YearPack["pensionExemption"],
): RuleResult<boolean> {
  if (input.sex === null) {
    return blocked("missingInput", ["person.sex"], "גיל הפרישה שונה לגבר ולאישה");
  }
  if (input.birthYear === null || input.birthMonth === null) {
    return blocked("missingInput", ["person.birthDate"], "גיל הפרישה נקבע לפי חודש ושנת הלידה");
  }
  const age =
    input.sex === "male"
      ? rules.retirementAge.male
      : rules.retirementAge.female.find((row) => row.bornUpToYear === null || input.birthYear! <= row.bornUpToYear);
  if (age === undefined) {
    return blocked("ruleUnverified", ["pensionExemption.retirementAge"], "לוח גיל הפרישה אינו מכסה את שנת הלידה");
  }
  // Absolute months make "reached by the end of the tax year" a comparison.
  const bornAt = input.birthYear * 12 + input.birthMonth;
  const reachedAt = bornAt + age.years * 12 + age.months;
  const endOfYear = input.taxYear * 12 + 12;
  return computed(reachedAt <= endOfYear, []);
}
