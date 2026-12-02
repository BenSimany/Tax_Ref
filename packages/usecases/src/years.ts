/**
 * Which tax years this build can actually be used for.
 *
 * A year is usable only when all three of its data files are present and parse:
 * the rule pack, the field catalog of that year's form 135, and the target map
 * derived from that catalog. They are verified independently of each other, so a
 * year can have one and not the others; listing a year that is missing a part
 * would offer the user a route that fails on the next click.
 */
import { loadFieldCatalog, loadTargetMaps } from "@tax/field-catalog";
import { SUPPORTED_YEARS, loadYearPack } from "@tax/rules-data";

export type YearAvailability = {
  taxYear: number;
  usable: boolean;
  /** What is missing, in Hebrew, when the year is not usable. */
  missing: string | null;
};

export function yearAvailability(taxDataRoot: string): YearAvailability[] {
  return SUPPORTED_YEARS.map((taxYear) => {
    try {
      loadYearPack(taxYear, taxDataRoot);
    } catch {
      return { taxYear, usable: false, missing: "חבילת כללים" };
    }
    try {
      loadFieldCatalog(taxYear, taxDataRoot);
    } catch {
      return { taxYear, usable: false, missing: "קטלוג שדות של הטופס" };
    }
    try {
      loadTargetMaps(taxYear, taxDataRoot);
    } catch {
      return { taxYear, usable: false, missing: "מפת יעד" };
    }
    return { taxYear, usable: true, missing: null };
  });
}

/** The usable years, most recent first, which is the order a user picks in. */
export function availableYears(taxDataRoot: string): number[] {
  return yearAvailability(taxDataRoot)
    .filter((y) => y.usable)
    .map((y) => y.taxYear)
    .sort((a, b) => b - a);
}
