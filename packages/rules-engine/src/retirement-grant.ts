/**
 * Section 9(7a): the grant paid on leaving work, and the grant paid on death.
 *
 * The two share one shape - an exempt amount per year of work, capped at the
 * year's own ceiling, multiplied by the years the grant is paid for - and they
 * differ in the share of the last salary, the ceiling, and above all in where
 * they are reported.
 *
 * 9(7a)(a), leaving work: the exemption is NOT something to apply for. The
 * Director has determined it generally, and the official "דע זכויותיך" says so
 * in as many words: 150% of the last monthly salary for each year of work, and
 * never more than the year's amount per year of work. Whatever is left is
 * charged at the ordinary rates and goes into field 258/272.
 *
 * 9(7a)(b), death: two months' salary per year of work, and the taxable
 * remainder is charged under section 125A at a rate capped at 40%. That route
 * does not exist on form 135 - see `deathGrantGuidance` - so the function for
 * it hands out an explanation and never a bottom line.
 *
 * Spreading the taxable part under section 8(c) takes the case off form 135
 * altogether, which the form's own list of disqualifiers says.
 */
import {
  ZERO,
  agorot,
  applyBps,
  blocked,
  bps,
  computed,
  min,
  toExactString,
  type Agorot,
  type Bps,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import type { YearPack } from "@tax/rules-data";

export type RetirementGrantInput = {
  /** The whole grant received in the tax year, before the exemption. */
  grant: Agorot;
  /** The last monthly salary, which the exemption is built on. */
  lastMonthlySalary: Agorot;
  /** Years of work the grant is paid for. A part year counts in proportion. */
  yearsOfWork: number;
  /** A grant paid on death is a different route and blocks. */
  paidOnDeath: boolean;
  /** Spreading under section 8(c) takes the case off form 135. */
  spreadingRequested: boolean | null;
};

export type RetirementGrantResult = {
  exempt: Agorot;
  /** The part that goes into field 258/272 at the ordinary rates. */
  taxable: Agorot;
  /** The exempt amount allowed for one year of work, for the trace. */
  exemptPerYearOfWork: Agorot;
};

export function retirementGrantExemption(
  input: RetirementGrantInput,
  pack: YearPack,
): RuleResult<RetirementGrantResult> {
  if (input.grant <= ZERO) {
    return computed({ exempt: ZERO, taxable: ZERO, exemptPerYearOfWork: ZERO }, []);
  }
  const rules = pack.retirementGrant;
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["retirementGrant"], rules.note);
  }
  if (input.paidOnDeath) {
    // Not "not implemented": form 135 has no route for it at all. The caller
    // can still get the figures and the explanation from deathGrantGuidance.
    return blocked("outOfScope", ["deathGrant"], pack.deathGrant.note);
  }
  if (input.spreadingRequested === null) {
    return blocked(
      "missingInput",
      ["retirementGrant.spreading"],
      "פריסת החלק החייב לפי סעיף 8(ג) משנה את החישוב לחלוטין, ולכן צריך לדעת אם התבקשה",
    );
  }
  if (input.spreadingRequested) {
    return blocked(
      "outOfScope",
      ["severanceSpread8c"],
      "מי שביקש פריסת פיצויים לפי סעיף 8(ג) אינו רשאי להשתמש בטופס 135 ועליו למלא טופס 1301",
    );
  }

  const basics = checkGrantBasics(input);
  if (basics !== null) return basics;

  const ceiling = ceilingNamed(pack, "retirementGrantExemptionPerYear9_7aA");
  if (ceiling === null) {
    return blocked(
      "ruleUnverified",
      ["ceilings.retirementGrantExemptionPerYear9_7aA"],
      `תקרת הפטור למענק פרישה לשנת ${pack.taxYear} אינה בחבילה`,
    );
  }

  const split = exemptAgainstAllowance(
    input,
    bps(rules.shareOfLastSalaryBps),
    ceiling,
  );
  return computed(split, [
    ...allowanceTrace(input, split, ceiling, rules.shareOfLastSalaryBps),
    {
      key: "retirementGrant.taxable",
      label: "החלק החייב, לשדה 258 או 272",
      detail: toExactString(split.taxable),
      amount: split.taxable,
    },
  ]);
}

export type DeathGrantGuidance = RetirementGrantResult & {
  /** The cap of section 125A on the taxable part. */
  maxRateBps: Bps;
  /** The form the taxable part has to be reported on. */
  requiredForm: string;
  /** Routes the taxpayer may choose instead, which this tool does not compute. */
  alternativeRoutes: readonly string[];
};

/**
 * What a grant paid on death comes to, and where it has to go.
 *
 * This is NOT an estimate and must never feed one. Form 135 cannot carry a
 * death grant: the explanation of field 258/272 names retirement grants and
 * pensions and nothing else, and the taxable part is charged under section
 * 125A at a rate capped at 40%, which is neither the ladder of section A nor
 * any of the rates section D lists. What the function does is tell the user
 * what the exempt part is, so that the figure on form 1301 is not a surprise.
 */
export function deathGrantGuidance(
  input: RetirementGrantInput,
  pack: YearPack,
): RuleResult<DeathGrantGuidance> {
  const rules = pack.deathGrant;
  if (!input.paidOnDeath) {
    return blocked(
      "ambiguousInput",
      ["deathGrant.paidOnDeath"],
      "המסלול הזה הוא למענק שהתקבל עקב מוות בלבד. מענק פרישה מחושב בנפרד",
    );
  }
  if (input.grant <= ZERO) {
    return blocked(
      "missingInput",
      ["deathGrant.grant"],
      "צריך את סכום המענק כדי לומר מה פטור ומה נותר לטופס 1301",
    );
  }

  const basics = checkGrantBasics(input);
  if (basics !== null) return basics;

  const ceiling = ceilingNamed(pack, "deathGrantExemptionPerYear9_7aB");
  if (ceiling === null) {
    return blocked(
      "ruleUnverified",
      ["ceilings.deathGrantExemptionPerYear9_7aB"],
      `תקרת הפטור למענק עקב מוות לשנת ${pack.taxYear} אינה בחבילה`,
    );
  }

  // The share comes from the pack, so this is literally the same arithmetic
  // the retirement grant runs, with a different share and a different ceiling.
  const split = exemptAgainstAllowance(input, bps(rules.shareOfLastSalaryBps), ceiling);

  return computed(
    {
      ...split,
      maxRateBps: bps(rules.maxRateBps),
      requiredForm: rules.requiredForm,
      alternativeRoutes: rules.alternativeRoutes,
    },
    [
      ...allowanceTrace(input, split, ceiling, rules.shareOfLastSalaryBps),
      {
        key: "deathGrant.taxable",
        label: `החלק החייב, לדיווח בטופס ${rules.requiredForm}`,
        detail:
          `${toExactString(split.taxable)}. על הסכום הזה חל סעיף 125א, שמגביל את שיעור ` +
          `המס ל-${rules.maxRateBps / 100}%. מס יסף עשוי לחול מעליו`,
        amount: split.taxable,
      },
      {
        key: "deathGrant.outOfForm135",
        label: "מדוע זה אינו בטופס 135",
        detail: rules.note,
        amount: null,
      },
      ...rules.alternativeRoutes.map((route) => ({
        key: "deathGrant.alternativeRoute",
        label: "מסלול חלופי שהנישום רשאי לבחור",
        detail: route,
        amount: null,
      })),
    ],
  );
}

/**
 * The checks both grants need, in one place so neither can drift from the
 * other. Returns the block, or null when the input is usable.
 */
function checkGrantBasics(input: RetirementGrantInput): RuleResult<never> | null {
  if (!(input.yearsOfWork > 0)) {
    return blocked(
      "missingInput",
      ["grant.yearsOfWork"],
      "הפטור נגזר ממספר שנות העבודה שבעדן שולם המענק",
    );
  }
  if (input.lastMonthlySalary <= ZERO) {
    return blocked(
      "missingInput",
      ["grant.lastMonthlySalary"],
      "הפטור הוא שיעור מהמשכורת האחרונה, ולכן נדרשת המשכורת האחרונה",
    );
  }
  return null;
}

/**
 * The shape both grants share: a share of the last salary, capped at the
 * year's ceiling, for each year of work, and never more than the grant itself.
 */
function exemptAgainstAllowance(
  input: RetirementGrantInput,
  share: Bps,
  ceiling: Agorot,
): RetirementGrantResult {
  const fromSalary = applyBps(input.lastMonthlySalary, share);
  const exemptPerYearOfWork = min(fromSalary, ceiling);
  // Years of work can be fractional, so the multiplication is done in whole
  // agorot through a twelfths-style scaling rather than on a float.
  const months = Math.round(input.yearsOfWork * 12);
  const allowance = ((exemptPerYearOfWork * BigInt(months)) / 12n) as Agorot;
  const exempt = min(input.grant, allowance);
  return { exempt, taxable: (input.grant - exempt) as Agorot, exemptPerYearOfWork };
}

function allowanceTrace(
  input: RetirementGrantInput,
  split: RetirementGrantResult,
  ceiling: Agorot,
  shareBps: number,
): TraceStep[] {
  const fromSalary = applyBps(input.lastMonthlySalary, bps(shareBps));
  return [
    {
      key: "grant.exemptPerYear",
      label: "פטור לכל שנת עבודה",
      detail:
        `${shareBps / 100}% מ-${toExactString(input.lastMonthlySalary)}` +
        (fromSalary > ceiling ? `, הוגבל לתקרה ${toExactString(ceiling)}` : ""),
      amount: split.exemptPerYearOfWork,
    },
    {
      key: "grant.exempt",
      label: "החלק הפטור של המענק",
      detail: `${toExactString(split.exemptPerYearOfWork)} × ${input.yearsOfWork} שנות עבודה`,
      amount: split.exempt,
    },
  ];
}

function ceilingNamed(pack: YearPack, key: string): Agorot | null {
  const value = (pack.ceilings as Record<string, unknown>)[key];
  return typeof value === "number" ? agorot(value) : null;
}
