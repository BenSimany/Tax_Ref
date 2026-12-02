/**
 * The ONLY place in the codebase where money arithmetic lives (spec 2.3).
 *
 * Money is always agorot, always an integer, always bigint. There is no
 * floating point anywhere in this module. `number` is never money.
 */

/** Agorot. 1 shekel = 100 agorot. Branded so a plain bigint cannot slip in. */
export type Agorot = bigint & { readonly __brand: "Agorot" };

/** Basis points. 10000 bps = 100%. 1000 bps = 10%. */
export type Bps = number & { readonly __brand: "Bps" };

export const ZERO = 0n as Agorot;

export class MoneyError extends Error {}

function assertSafeInt(n: number, what: string): void {
  if (!Number.isInteger(n)) throw new MoneyError(`${what} must be an integer, got ${n}`);
  if (!Number.isSafeInteger(n)) throw new MoneyError(`${what} is outside the safe integer range: ${n}`);
}

/** Builds Agorot from an integer count of agorot. */
export function agorot(n: number | bigint): Agorot {
  if (typeof n === "bigint") return n as Agorot;
  assertSafeInt(n, "agorot");
  return BigInt(n) as Agorot;
}

/**
 * Builds Agorot from whole shekels. Use only for constants that are stated in
 * whole shekels; anything read from a document goes through `parseAmount`.
 */
export function shekels(n: number): Agorot {
  assertSafeInt(n, "shekels");
  return (BigInt(n) * 100n) as Agorot;
}

export function bps(n: number): Bps {
  assertSafeInt(n, "bps");
  if (n < 0) throw new MoneyError(`bps must not be negative, got ${n}`);
  return n as Bps;
}

export function add(...xs: readonly Agorot[]): Agorot {
  let total = 0n;
  for (const x of xs) total += x;
  return total as Agorot;
}

export function sub(a: Agorot, b: Agorot): Agorot {
  return (a - b) as Agorot;
}

export function neg(a: Agorot): Agorot {
  return -a as Agorot;
}

export function isZero(a: Agorot): boolean {
  return a === 0n;
}

export function isNegative(a: Agorot): boolean {
  return a < 0n;
}

export function cmp(a: Agorot, b: Agorot): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function max(a: Agorot, b: Agorot): Agorot {
  return a >= b ? a : b;
}

export function min(a: Agorot, b: Agorot): Agorot {
  return a <= b ? a : b;
}

/** Clamps to at least zero. Tax after credits can never be negative. */
export function atLeastZero(a: Agorot): Agorot {
  return a > 0n ? a : ZERO;
}

/**
 * Multiplies by a rate in basis points, truncating towards zero.
 * Truncation is deliberate: it keeps intermediate results exact in agorot and
 * matches how the reference scenarios were reproduced. Rounding happens only
 * at display time, via `toDisplayShekels`.
 */
export function applyBps(amount: Agorot, rate: Bps): Agorot {
  const product = amount * BigInt(rate);
  return (product / 10000n) as Agorot;
}

/**
 * Multiplies by a rate in basis points, keeping the remainder so a caller that
 * sums several segments loses nothing. Used by the bracket walker.
 */
export function applyBpsExact(amount: Agorot, rate: Bps): { whole: Agorot; remainder: bigint } {
  const product = amount * BigInt(rate);
  return { whole: (product / 10000n) as Agorot, remainder: product % 10000n };
}

/**
 * Applies a rate to each amount and sums, dividing ONCE at the end.
 *
 * Summing after each division loses up to an agora per part, which shows up as
 * soon as two parts land on half an agora. The official simulator divides the
 * total, so this is both the more accurate answer and the matching one.
 */
export function applyBpsSum(parts: readonly (readonly [Agorot, Bps])[]): Agorot {
  let scaled = 0n;
  for (const [amount, rate] of parts) scaled += amount * BigInt(rate);
  return (scaled / 10000n) as Agorot;
}

/**
 * Applies a rate to an amount for part of a year, dividing once at the end.
 *
 * The settlement discount is a share of income for the months the taxpayer
 * lived there, and the official simulator prorates the INCOME rather than the
 * ceiling, which is what this expresses.
 */
export function applyBpsForMonths(amount: Agorot, rate: Bps, months: number): Agorot {
  assertSafeInt(months, "months");
  if (months < 0 || months > 12) throw new MoneyError(`months must be 0 to 12, got ${months}`);
  return ((amount * BigInt(rate) * BigInt(months)) / 120000n) as Agorot;
}

/** Multiplies by a count of quarter credit points, e.g. 9 quarters = 2.25 points. */
export function applyQuarterPoints(pointValue: Agorot, quarters: number): Agorot {
  assertSafeInt(quarters, "quarters");
  if (quarters < 0) throw new MoneyError(`quarters must not be negative, got ${quarters}`);
  return ((pointValue * BigInt(quarters)) / 4n) as Agorot;
}

/** Credit points expressed in quarters. 2.25 points -> 9. Rejects anything not on a quarter. */
export function pointsToQuarters(points: number): number {
  const quarters = points * 4;
  if (!Number.isInteger(Math.round(quarters * 1e6) / 1e6) || Math.abs(quarters - Math.round(quarters)) > 1e-9) {
    throw new MoneyError(`credit points must fall on a quarter, got ${points}`);
  }
  return Math.round(quarters);
}

/**
 * Multiplies by a count of twelfth credit points.
 *
 * A quarter is not the smallest unit the law uses: section 39A gives a
 * discharged soldier a SIXTH of a point for each entitled month, or a twelfth
 * for short service, and the new-immigrant schedule is written in twelfths.
 * Twelfths divide all three exactly, so credit points are summed in twelfths
 * and this is the only place they turn into money.
 */
export function applyTwelfthPoints(pointValue: Agorot, twelfths: number): Agorot {
  assertSafeInt(twelfths, "twelfths");
  if (twelfths < 0) throw new MoneyError(`twelfths must not be negative, got ${twelfths}`);
  return ((pointValue * BigInt(twelfths)) / 12n) as Agorot;
}

/** Credit points expressed in twelfths. 2.25 points -> 27. Rejects anything off a twelfth. */
export function pointsToTwelfths(points: number): number {
  const twelfths = points * 12;
  if (Math.abs(twelfths - Math.round(twelfths)) > 1e-9) {
    throw new MoneyError(`credit points must fall on a twelfth, got ${points}`);
  }
  return Math.round(twelfths);
}

/**
 * Parses an amount as printed on an Israeli tax document.
 *
 * Handles thousands separators, a trailing or leading minus, parentheses for
 * negatives, a shekel sign, and up to two decimals. Rejects anything it cannot
 * read exactly, because a silently misread amount is the worst failure this
 * tool can have.
 */
export function parseAmount(raw: string): Agorot {
  const text = raw
    .replace(/[‎‏‪-‮]/g, "")
    .replace(/[₪\s]/g, "")
    .trim();
  if (text === "") throw new MoneyError("empty amount");

  let negative = false;
  let body = text;
  if (/^\(.*\)$/.test(body)) {
    negative = true;
    body = body.slice(1, -1);
  }
  if (body.startsWith("-")) {
    negative = !negative;
    body = body.slice(1);
  } else if (body.endsWith("-")) {
    negative = !negative;
    body = body.slice(0, -1);
  }

  if (!/^[\d,]+(\.\d{1,2})?$/.test(body)) {
    throw new MoneyError(`cannot parse amount: ${JSON.stringify(raw)}`);
  }
  const [intPartRaw, fracPartRaw] = body.split(".") as [string, string | undefined];
  // A comma may only group three digits, otherwise it is not a thousands separator.
  const groups = intPartRaw.split(",");
  if (groups.length > 1) {
    const [first, ...rest] = groups as [string, ...string[]];
    if (first.length === 0 || first.length > 3 || rest.some((g) => g.length !== 3)) {
      throw new MoneyError(`malformed thousands grouping: ${JSON.stringify(raw)}`);
    }
  }
  const intPart = groups.join("");
  const frac = (fracPartRaw ?? "").padEnd(2, "0");
  const value = BigInt(intPart) * 100n + BigInt(frac);
  return (negative ? -value : value) as Agorot;
}

/** Exact string, e.g. "13435.20". For exports and tests, never for display. */
export function toExactString(a: Agorot): string {
  const negative = a < 0n;
  const abs = negative ? -a : a;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${negative ? "-" : ""}${whole}.${frac.toString().padStart(2, "0")}`;
}

/**
 * Rounds to whole shekels for display, half away from zero.
 *
 * The official simulator shows whole shekels. Our reference scenarios land on
 * .20 and .80 so they never exercise the exact half; the half-shekel case is
 * flagged as not yet verified against the simulator (spec 7.4).
 */
export function toDisplayShekels(a: Agorot): number {
  const negative = a < 0n;
  const abs = negative ? -a : a;
  const whole = abs / 100n;
  const frac = abs % 100n;
  const rounded = frac >= 50n ? whole + 1n : whole;
  const n = Number(rounded);
  if (!Number.isSafeInteger(n)) throw new MoneyError(`amount too large to display: ${a}`);
  return negative ? -n : n;
}

/** True when rounding this amount for display hits the unverified half-shekel case. */
export function isHalfShekel(a: Agorot): boolean {
  const abs = a < 0n ? -a : a;
  return abs % 100n === 50n;
}

/** Formats for the Hebrew UI, e.g. "13,435 ש״ח". */
export function formatShekels(a: Agorot): string {
  const n = toDisplayShekels(a);
  return `${n.toLocaleString("he-IL")} ש״ח`;
}
