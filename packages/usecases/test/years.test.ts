import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { availableYears, yearAvailability } from "@tax/usecases";

const SHIPPED = join(fileURLToPath(new URL("../../..", import.meta.url)), "data", "tax");

describe("which tax years this build can be used for", () => {
  it("offers 2020 to 2025, newest first", () => {
    expect(availableYears(SHIPPED)).toEqual([2025, 2024, 2023, 2022, 2021, 2020]);
  });

  it("reports every shipped year as usable, with nothing missing", () => {
    for (const year of yearAvailability(SHIPPED)) {
      expect(year.usable, String(year.taxYear)).toBe(true);
      expect(year.missing).toBeNull();
    }
  });

  it("refuses to offer a year that has a rule pack but no field catalog", () => {
    // The rule pack and the catalog are verified separately, so this can happen
    // whenever a year's official form has not been read yet. Offering the year
    // anyway would hand the user a route that fails on the next click, or worse,
    // one that borrows another year's field codes.
    const root = mkdtempSync(join(tmpdir(), "tax-years-"));
    mkdirSync(join(root, "2025"));
    writeFileSync(
      join(root, "2025", "rules.json"),
      readFileSync(join(SHIPPED, "2025", "rules.json"), "utf8"),
      "utf8",
    );

    const only2025 = yearAvailability(root).find((y) => y.taxYear === 2025)!;
    expect(only2025.usable).toBe(false);
    expect(only2025.missing).toContain("קטלוג שדות");
    expect(availableYears(root)).toEqual([]);
  });

  it("names the rule pack when that is the missing part", () => {
    const empty = mkdtempSync(join(tmpdir(), "tax-years-empty-"));
    for (const year of yearAvailability(empty)) {
      expect(year.missing).toBe("חבילת כללים");
    }
  });
});
