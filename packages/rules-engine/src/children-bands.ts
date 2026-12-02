/**
 * Resolves a child's age to a band of the year's children table.
 *
 * The bands are printed on the form and differ by year: 2021 uses
 * born / 1-5 / 6-17 / 18, while 2024 and 2025 use born / 1-2 / 3 / 4-5 / 6-17 / 18.
 * The band keys therefore come from the pack and are parsed here, so adding a
 * year never means touching this code.
 */
import { blocked, computed, type RuleResult } from "@tax/core-model";
import type { ChildrenTable } from "@tax/rules-data";

export type ChildColumn = keyof ChildrenTable;

export const BORN_BAND = "born";

type ParsedBand =
  | { kind: "born"; key: string }
  | { kind: "exact"; key: string; age: number }
  | { kind: "range"; key: string; from: number; to: number };

function parseBand(key: string): ParsedBand | null {
  if (key === BORN_BAND) return { kind: "born", key };
  const range = key.match(/^(\d+)-(\d+)$/);
  if (range) {
    const from = Number(range[1]);
    const to = Number(range[2]);
    return to >= from ? { kind: "range", key, from, to } : null;
  }
  const exact = key.match(/^(\d+)$/);
  if (exact) return { kind: "exact", key, age: Number(exact[1]) };
  return null;
}

/**
 * The age a child reaches during the tax year, which is how the form words it
 * ("מלאו לו X שנים בשנת המס").
 */
export function ageInTaxYear(birthYear: number, taxYear: number): number {
  return taxYear - birthYear;
}

/** Highest age any band of this table covers, used to tell a gap from no entitlement. */
function highestCoveredAge(bands: Readonly<Record<string, number>>): number {
  let highest = 0;
  for (const key of Object.keys(bands)) {
    const parsed = parseBand(key);
    if (!parsed) continue;
    if (parsed.kind === "exact") highest = Math.max(highest, parsed.age);
    if (parsed.kind === "range") highest = Math.max(highest, parsed.to);
  }
  return highest;
}

/**
 * Credit points for one child in one tax year.
 *
 * Returns 0 for a child older than every band, which is the correct outcome and
 * not a gap. A child inside the covered range with no matching band IS a gap in
 * the pack, and blocks rather than silently scoring zero (spec 7.4).
 */
export function pointsForChild(
  table: ChildrenTable,
  column: ChildColumn,
  birthYear: number,
  taxYear: number,
): RuleResult<number> {
  const bands = table[column];
  const age = ageInTaxYear(birthYear, taxYear);

  if (age < 0) {
    return computed(0, []);
  }

  const wanted = age === 0 ? BORN_BAND : null;
  for (const [key, points] of Object.entries(bands)) {
    const parsed = parseBand(key);
    if (!parsed) {
      return blocked("ruleUnverified", ["creditPoints.children"], `קבוצת גיל לא מזוהה בחבילה: ${key}`);
    }
    if (wanted === BORN_BAND) {
      if (parsed.kind === "born") return computed(points, []);
      continue;
    }
    if (parsed.kind === "exact" && parsed.age === age) return computed(points, []);
    if (parsed.kind === "range" && age >= parsed.from && age <= parsed.to) return computed(points, []);
  }

  if (age <= highestCoveredAge(bands)) {
    return blocked(
      "ruleUnverified",
      ["creditPoints.children"],
      `אין קבוצת גיל בחבילת ${taxYear} שמכסה גיל ${age}`,
    );
  }
  return computed(0, []);
}
