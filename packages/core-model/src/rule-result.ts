/**
 * The verification discipline of spec 7.4.
 *
 * Every tax rule returns either a computed value with a trace, or a block.
 * A block propagates upwards: if one rule is blocked the whole estimate is
 * blocked. There is no silent default and a missing rule is never zero.
 */
import type { Agorot } from "./money.js";

export type VerificationStatus = "verified" | "partial" | "unverified";

export type Verification = {
  ruleKey: string;
  status: VerificationStatus;
  /** Link or citation of the official source. */
  source: string;
  verifiedOn: string;
  /** Ids of scenarios run against the official simulator. */
  simulatorScenarios: readonly string[];
};

export const BLOCK_REASONS = [
  "ruleUnverified",
  "missingInput",
  "ambiguousInput",
  "outOfScope",
  "conflictingValues",
  "yearNotSupported",
  "aboveSurtaxThreshold",
  "needsForm1301",
  "needsForm134",
] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export const BLOCK_REASON_LABELS: Readonly<Record<BlockReason, string>> = {
  ruleUnverified: "הכלל הנדרש לחישוב טרם אומת מול מקור רשמי",
  missingInput: "חסר נתון נדרש",
  ambiguousInput: "נתון דו משמעי שטרם הוכרע",
  outOfScope: "המקרה מחוץ להיקף החישוב של הגרסה הזו",
  conflictingValues: "יש ערכים סותרים לאותו נתון",
  yearNotSupported: "אין חבילת כללים מאומתת לשנה הזו",
  aboveSurtaxThreshold: "ההכנסה מעל סף מס היסף, ולכן האומדן חסום",
  needsForm1301: "המקרה מחייב דוח שנתי ליחיד, טופס 1301, ולא טופס 135",
  needsForm134: "המקרה מחייב טופס 134 לחישוב ההפרשות העודפות",
};

/** One explainable line of a calculation, shown to the user as-is. */
export type TraceStep = {
  key: string;
  label: string;
  /** e.g. "84,120 x 10%" */
  detail: string;
  amount: Agorot | null;
};

export type Blocked = {
  readonly kind: "blocked";
  readonly reason: BlockReason;
  /** What is needed to unblock, as rule keys or field keys. */
  readonly needs: readonly string[];
  readonly note?: string;
};

export type Computed<O> = {
  readonly kind: "computed";
  readonly value: O;
  readonly trace: readonly TraceStep[];
};

export type RuleResult<O> = Computed<O> | Blocked;

export function computed<O>(value: O, trace: readonly TraceStep[] = []): Computed<O> {
  return { kind: "computed", value, trace };
}

export function blocked(reason: BlockReason, needs: readonly string[], note?: string): Blocked {
  return note === undefined
    ? { kind: "blocked", reason, needs }
    : { kind: "blocked", reason, needs, note };
}

export function isBlocked<O>(r: RuleResult<O>): r is Blocked {
  return r.kind === "blocked";
}

export function isComputed<O>(r: RuleResult<O>): r is Computed<O> {
  return r.kind === "computed";
}

/**
 * Combines results. The first block wins, and its needs are merged with the
 * needs of any other block, so the user sees everything missing at once.
 */
export function allComputed<T extends readonly RuleResult<unknown>[]>(
  results: T,
): Blocked | { kind: "computed"; values: { [K in keyof T]: T[K] extends RuleResult<infer O> ? O : never }; trace: TraceStep[] } {
  const blocks = results.filter(isBlocked);
  if (blocks.length > 0) {
    const first = blocks[0]!;
    const needs = [...new Set(blocks.flatMap((b) => b.needs))];
    return { kind: "blocked", reason: first.reason, needs, ...(first.note === undefined ? {} : { note: first.note }) };
  }
  const trace = results.flatMap((r) => (isComputed(r) ? [...r.trace] : []));
  const values = results.map((r) => (r as Computed<unknown>).value);
  return { kind: "computed", values: values as never, trace };
}

/** Maps a computed value, passing a block through untouched. */
export function mapResult<A, B>(r: RuleResult<A>, f: (a: A, trace: readonly TraceStep[]) => Computed<B> | Blocked): RuleResult<B> {
  return isBlocked(r) ? r : f(r.value, r.trace);
}
