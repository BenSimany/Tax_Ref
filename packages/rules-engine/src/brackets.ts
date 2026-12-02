/**
 * Walks the tax brackets. Pure: every number comes from the year pack, and the
 * boundary check forbids a numeric literal above 999 in this package (spec 2.3).
 */
import {
  ZERO,
  add,
  applyBps,
  blocked,
  computed,
  sub,
  toExactString,
  type Agorot,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import type { Bracket, YearPack } from "@tax/rules-data";
import { isRuleVerified } from "@tax/rules-data";

export type BracketKind = "personalExertion" | "nonPersonalExertion";

/**
 * Gross tax on a taxable income, before credits.
 *
 * Each bracket is charged on the slice of income inside it. The trace records
 * the slice and the rate so the user sees the same arithmetic the official
 * explanatory sheets print.
 */
export function grossTax(
  taxableIncome: Agorot,
  kind: BracketKind,
  pack: YearPack,
): RuleResult<Agorot> {
  if (!isRuleVerified(pack, "brackets")) {
    return blocked("ruleUnverified", ["brackets"]);
  }
  if (taxableIncome < ZERO) {
    return blocked("ambiguousInput", ["taxableIncome"], "הכנסה חייבת שלילית אינה נתמכת");
  }

  const brackets: readonly Bracket[] = pack.brackets[kind];
  const trace: TraceStep[] = [];
  let tax = ZERO;
  let floor = ZERO;

  for (const [index, bracket] of brackets.entries()) {
    if (floor >= taxableIncome) break;
    const top = bracket.through ?? taxableIncome;
    const sliceTop = top < taxableIncome ? top : taxableIncome;
    const slice = sub(sliceTop, floor);
    if (slice > ZERO) {
      const part = applyBps(slice, bracket.bps);
      tax = add(tax, part);
      trace.push({
        key: `bracket.${index}`,
        label: bracket.through === null ? "מכל שקל נוסף" : `עד ${toExactString(bracket.through)}`,
        detail: `${toExactString(slice)} × ${bracket.bps / 100}%`,
        amount: part,
      });
    }
    floor = top;
  }

  return computed(tax, trace);
}

/**
 * Tax on income that is not from personal exertion, which section 121(b) puts
 * on its own ladder STACKED ABOVE the personal-exertion income rather than
 * charged from the first shekel. Confirmed against the official simulator: the
 * same 50,000 of such income cost 31% on top of a 120,000 salary and 35% on
 * top of a 250,000 one, and crossing a bracket inside the slice split it.
 */
export function stackedNonPersonalExertionTax(
  personalExertionIncome: Agorot,
  nonPersonalExertionIncome: Agorot,
  pack: YearPack,
): RuleResult<Agorot> {
  if (nonPersonalExertionIncome <= ZERO) return computed(ZERO, []);
  const together = grossTax(add(personalExertionIncome, nonPersonalExertionIncome), "nonPersonalExertion", pack);
  if (together.kind === "blocked") return together;
  const alone = grossTax(personalExertionIncome, "nonPersonalExertion", pack);
  if (alone.kind === "blocked") return alone;
  const tax = sub(together.value, alone.value);
  return computed(tax, [
    {
      key: "tax.nonPersonalExertion",
      label: "מס על הכנסה שאינה מיגיעה אישית, סעיף 121ב",
      detail: `${toExactString(nonPersonalExertionIncome)} מעל ${toExactString(personalExertionIncome)}`,
      amount: tax,
    },
  ]);
}

/**
 * Section 121B surtax. Charged on the part of taxable income above the
 * threshold. From 2025 there is an extra rate on income from capital sources.
 *
 * The estimate is blocked above the threshold rather than computed, because no
 * scenario at that level has been run against the official simulator (spec 7.3).
 */
export function surtax(
  taxableIncome: Agorot,
  capitalSourceIncome: Agorot,
  pack: YearPack,
): RuleResult<Agorot> {
  if (taxableIncome <= pack.surtax.threshold) {
    return computed(ZERO, []);
  }
  return blocked(
    "aboveSurtaxThreshold",
    ["surtax"],
    `ההכנסה החייבת עולה על ${toExactString(pack.surtax.threshold)}. ` +
      (pack.surtax.capitalSourcesExtraBps > 0 && capitalSourceIncome > ZERO
        ? "חל גם מס נוסף על מקורות הוניים. "
        : "") +
      "האומדן חסום עד שתרחיש בגובה הזה יאומת מול הסימולטור.",
  );
}

/** Marginal rate at a given income, for display only. */
export function marginalBps(taxableIncome: Agorot, kind: BracketKind, pack: YearPack): number {
  const brackets = pack.brackets[kind];
  for (const bracket of brackets) {
    if (bracket.through === null || taxableIncome <= bracket.through) return bracket.bps;
  }
  return brackets[brackets.length - 1]!.bps;
}
