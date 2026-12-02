/**
 * Capital gain from traded securities, annex C of the return (form 1322).
 *
 * The form itself is the specification. It prints five rate columns for an
 * individual - 15%, 20%, 25%, 30% and 35% - and five rows of offsets in a
 * fixed order: the year's own securities losses, then losses carried forward,
 * then capital losses that are not from securities, then business losses. Only
 * the first two are modelled here; the other two mean the case belongs on form
 * 1301 and they block.
 *
 * What the form does NOT say is which rate column a loss comes off first. The
 * Tax Authority's circular 10/2025 describes that as a choice the taxpayer has
 * some latitude in. The choice is therefore made explicitly, for the highest
 * rate first, because that is the one that leaves the smallest tax, and the
 * trace says so rather than presenting it as the only arithmetic.
 */
import {
  ZERO,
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

/** A gain, at the rate the form puts it under. */
export type CapitalGainBucket = {
  rateBps: Bps;
  gain: Agorot;
};

export type CapitalGainsInput = {
  /** Gains before any offset, one entry per rate the form prints. */
  buckets: readonly CapitalGainBucket[];
  /** A loss on securities sold in the tax year. */
  currentYearLoss: Agorot;
  /** A securities loss carried forward from 2006 onwards. */
  carriedForwardLoss: Agorot;
  /**
   * A capital loss that is not from securities, or a business loss. Either one
   * takes the case outside form 135, so a positive amount blocks.
   */
  otherLosses: Agorot;
};

export type CapitalGainsResult = {
  tax: Agorot;
  /** The part of each rate bucket left after the offsets. */
  taxableByRate: readonly { rateBps: Bps; taxable: Agorot }[];
  /** What is left of the year's own loss, for the interest and dividend table. */
  unusedCurrentYearLoss: Agorot;
  /** What is left to carry into the next year, which is field 166. */
  lossToCarryForward: Agorot;
};

export function capitalGainsOnSecurities(
  input: CapitalGainsInput,
  pack: YearPack,
): RuleResult<CapitalGainsResult> {
  const rules = pack.capitalGainsSecurities;
  // Checked before the empty case, so a negative amount is caught rather than
  // read as "no gain at all".
  for (const bucket of input.buckets) {
    if (bucket.gain < ZERO) {
      return blocked(
        "ambiguousInput",
        ["capitalGains.gain"],
        "רווח שלילי אינו רווח. הפסד נרשם בשדה ההפסדים ולא כרווח שלילי",
      );
    }
  }
  const nothing =
    input.buckets.every((b) => b.gain <= ZERO) &&
    input.currentYearLoss <= ZERO &&
    input.carriedForwardLoss <= ZERO;
  if (nothing) {
    return computed(
      { tax: ZERO, taxableByRate: [], unusedCurrentYearLoss: ZERO, lossToCarryForward: ZERO },
      [],
    );
  }
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["capitalGainsSecurities"], rules.note);
  }
  if (input.otherLosses > ZERO) {
    return blocked("outOfScope", ["capitalGains.otherLosses"], rules.outOfScope);
  }

  const known = new Set(rules.rateBuckets.map((b) => b.bps));
  for (const bucket of input.buckets) {
    if (!known.has(bucket.rateBps)) {
      return blocked(
        "outOfScope",
        ["capitalGains.rate"],
        `שיעור ${bucket.rateBps / 100}% אינו אחד מהשיעורים שטופס 1322 מדפיס ליחיד`,
      );
    }
  }

  const trace: TraceStep[] = [];
  // Highest rate first. This is the taxpayer's choice to make, and it is the
  // one that leaves the smallest tax.
  const order = [...input.buckets].sort((a, b) => b.rateBps - a.rateBps);
  const remaining = new Map<Bps, Agorot>(order.map((b) => [b.rateBps, b.gain]));

  let current = input.currentYearLoss > ZERO ? input.currentYearLoss : ZERO;
  let carried = input.carriedForwardLoss > ZERO ? input.carriedForwardLoss : ZERO;
  for (const [label, pool] of [
    ["הפסד הון שוטף מניירות ערך", "current"],
    ["הפסד הון מועבר מניירות ערך", "carried"],
  ] as const) {
    for (const bucket of order) {
      const left = pool === "current" ? current : carried;
      if (left <= ZERO) break;
      const gain = remaining.get(bucket.rateBps)!;
      if (gain <= ZERO) continue;
      const used = min(gain, left);
      remaining.set(bucket.rateBps, (gain - used) as Agorot);
      if (pool === "current") current = (current - used) as Agorot;
      else carried = (carried - used) as Agorot;
      trace.push({
        key: "capitalGains.offset",
        label,
        detail: `${toExactString(used)} כנגד רווח בשיעור ${bucket.rateBps / 100}%`,
        amount: used,
      });
    }
  }

  const taxableByRate = order
    .map((b) => ({ rateBps: b.rateBps, taxable: remaining.get(b.rateBps)! }))
    .filter((b) => b.taxable > ZERO);
  const tax = applyBpsSum(taxableByRate.map((b) => [b.taxable, b.rateBps] as const));
  if (taxableByRate.length > 0) {
    trace.push({
      key: "capitalGains.tax",
      label: "מס על רווח הון מניירות ערך",
      detail: taxableByRate.map((b) => `${toExactString(b.taxable)} × ${b.rateBps / 100}%`).join(" + "),
      amount: tax,
    });
  }
  if (order.length > 1 && (input.currentYearLoss > ZERO || input.carriedForwardLoss > ZERO)) {
    trace.push({
      key: "capitalGains.allocationChoice",
      label: "סדר הקיזוז בין שיעורי המס",
      detail:
        "הטופס אינו קובע מאיזו עמודה מקזזים קודם, והבחירה נתונה לנישום. כאן קוזז " +
        "קודם כנגד השיעור הגבוה, שהוא הבחירה שממזערת את המס",
      amount: null,
    });
  }

  return computed(
    {
      tax,
      taxableByRate,
      unusedCurrentYearLoss: current,
      // A current-year loss that found no gain is carried forward too, once it
      // has had its turn against interest and dividends.
      lossToCarryForward: carried,
    },
    trace,
  );
}

/**
 * The auxiliary table of form 1322: what is left of the year's securities loss
 * comes off interest and dividends from securities, but only where the rate on
 * them does not exceed the ceiling the form prints.
 *
 * Returns how much of each line is relieved, keyed the same way the caller
 * passed them in, so the caller can take it off before charging the tax.
 */
export function securitiesLossAgainstInterest(
  unusedLoss: Agorot,
  lines: readonly { key: string; amount: Agorot; rateBps: Bps }[],
  pack: YearPack,
): RuleResult<{ relieved: ReadonlyMap<string, Agorot>; unusedLoss: Agorot }> {
  const rules = pack.capitalGainsSecurities;
  if (unusedLoss <= ZERO) return computed({ relieved: new Map(), unusedLoss: ZERO }, []);
  if (rules.status !== "verified") {
    return blocked("ruleUnverified", ["capitalGainsSecurities"], rules.note);
  }

  const ceiling = bps(rules.interestOffsetMaxBps);
  // Highest rate first again, for the same reason and with the same caveat.
  const eligible = lines
    .filter((l) => l.rateBps <= ceiling && l.amount > ZERO)
    .sort((a, b) => b.rateBps - a.rateBps);
  const relieved = new Map<string, Agorot>();
  const trace: TraceStep[] = [];
  let left = unusedLoss;
  for (const line of eligible) {
    if (left <= ZERO) break;
    const used = min(line.amount, left);
    relieved.set(line.key, used);
    left = (left - used) as Agorot;
    trace.push({
      key: "capitalGains.interestOffset",
      label: "קיזוז הפסד מניירות ערך כנגד ריבית ודיבידנד",
      detail: `${toExactString(used)} כנגד הכנסה בשיעור ${line.rateBps / 100}%`,
      amount: used,
    });
  }
  return computed({ relieved, unusedLoss: left }, trace);
}
