import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toExactString } from "@tax/core-model";
import {
  assertPackInvariants,
  isRuleVerified,
  isSupportedYear,
  loadYearPack,
  PackError,
  parseYearPack,
  ruleVersionOf,
  SUPPORTED_YEARS,
  unverifiedAmong,
} from "../src/index.js";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));

describe("loading the shipped packs", () => {
  it.each(SUPPORTED_YEARS)("loads and validates %i", (year) => {
    const pack = loadYearPack(year, DATA_ROOT);
    expect(pack.taxYear).toBe(year);
    expect(pack.status).toBe("verified");
    expect(() => assertPackInvariants(pack)).not.toThrow();
  });

  it("refuses a year with no verified source", () => {
    // 2020 is the earliest year read so far. Either side of the range there
    // is no pack, and asking for one has to fail rather than fall back to a
    // neighbouring year's figures (spec 7.1).
    expect(isSupportedYear(2020)).toBe(true);
    expect(isSupportedYear(2019)).toBe(false);
    expect(() => loadYearPack(2019, DATA_ROOT)).toThrow(PackError);
    expect(() => loadYearPack(2026, DATA_ROOT)).toThrow(PackError);
  });

  it("carries a rule version that identifies the pack", () => {
    expect(ruleVersionOf(loadYearPack(2025, DATA_ROOT))).toBe("2025.v2.2026-11-13");
  });
});

describe("the numbers the packs must carry", () => {
  const expected = [
    { year: 2021, firstBracketTop: "75480.00", point: "2616.00", surtax: "647640.00" },
    { year: 2022, firstBracketTop: "77400.00", point: "2676.00", surtax: "663240.00" },
    { year: 2023, firstBracketTop: "81480.00", point: "2820.00", surtax: "698280.00" },
    { year: 2024, firstBracketTop: "84120.00", point: "2904.00", surtax: "721560.00" },
    { year: 2025, firstBracketTop: "84120.00", point: "2904.00", surtax: "721560.00" },
  ] as const;

  it.each(expected)("$year matches the official booklet", ({ year, firstBracketTop, point, surtax }) => {
    const pack = loadYearPack(year, DATA_ROOT);
    expect(toExactString(pack.brackets.personalExertion[0]!.through!)).toBe(firstBracketTop);
    expect(toExactString(pack.creditPoint.annual)).toBe(point);
    expect(toExactString(pack.surtax.threshold)).toBe(surtax);
  });

  it("knows that 2025 added the 2% surtax on capital sources", () => {
    expect(loadYearPack(2024, DATA_ROOT).surtax.capitalSourcesExtraBps).toBe(0);
    expect(loadYearPack(2025, DATA_ROOT).surtax.capitalSourcesExtraBps).toBe(200);
  });

  it("carries a different children table for each legislative regime", () => {
    const c = (y: number) => loadYearPack(y, DATA_ROOT).creditPoints.children.column1;
    // 2021: no extra point for 6-12, nothing special for 0-3
    expect(c(2021)["6-17"]).toBe(1);
    expect(c(2021)["born"]).toBe(1.5);
    // 2022-2023: temporary order then permanent law, extra point for 6-12
    expect(c(2022)["6-12"]).toBe(2);
    expect(c(2023)["6-12"]).toBe(2);
    expect(c(2023)["13-17"]).toBe(1);
    // 2024-2025: extended to 6-17, plus the 0-3 scheme
    expect(c(2024)["6-17"]).toBe(2);
    expect(c(2024)["1-2"]).toBe(4.5);
    expect(c(2025)["3"]).toBe(3.5);
    // a child aged one is worth 2.5 points in 2023 and 4.5 in 2024
    expect(c(2023)["1-5"]).toBe(2.5);
    expect(c(2024)["1-2"]).toBe(4.5);
  });

  it("gives a married man fewer points from age six than column 1", () => {
    const pack = loadYearPack(2025, DATA_ROOT);
    expect(pack.creditPoints.children.column2["6-17"]).toBe(1);
    expect(pack.creditPoints.children.column2["18"]).toBe(0);
  });
});

describe("verification gating", () => {
  it("reports the rules that are not verified", () => {
    const pack = loadYearPack(2025, DATA_ROOT);
    expect(isRuleVerified(pack, "brackets")).toBe(true);
    expect(isRuleVerified(pack, "creditPoints.children")).toBe(true);
    // Section 39A was verified against the official simulator and left the list.
    expect(isRuleVerified(pack, "dischargedSoldier")).toBe(true);
    // Nothing is left unverified in the 2025 pack.
    expect(isRuleVerified(pack, "capitalGains")).toBe(true);
    // The settlement discount was verified too. Nothing is left in the 2025
    // list, so the prefix matching is exercised on a year that still has gaps.
    expect(isRuleVerified(pack, "settlements")).toBe(true);
    // Every shipped year is now fully verified, section 44 included, so the
    // prefix matching is exercised on a pack with an entry put there on
    // purpose rather than on whichever year still happened to have a gap.
    for (const year of SUPPORTED_YEARS) {
      expect(loadYearPack(year, DATA_ROOT).unverified, String(year)).toEqual([]);
    }
    const withGap = parseYearPack({
      ...(JSON.parse(readFileSync(join(DATA_ROOT, "2025", "rules.json"), "utf8")) as object),
      unverified: ["institutionCredit"],
    });
    expect(isRuleVerified(withGap, "institutionCredit")).toBe(false);
    expect(isRuleVerified(withGap, "institutionCredit.anything")).toBe(false);
    // A rule that merely starts with the same letters is NOT covered by it.
    expect(isRuleVerified(withGap, "institution")).toBe(true);
  });

  it("collects every unverified rule touched by a calculation", () => {
    const pack = loadYearPack(2025, DATA_ROOT);
    expect(
      unverifiedAmong(pack, ["brackets", "dischargedSoldier", "settlements", "capitalGains"]),
    ).toEqual([]);
    const withGap = parseYearPack({
      ...(JSON.parse(readFileSync(join(DATA_ROOT, "2025", "rules.json"), "utf8")) as object),
      unverified: ["institutionCredit"],
    });
    expect(unverifiedAmong(withGap, ["brackets", "institutionCredit"])).toEqual(["institutionCredit"]);
    expect(unverifiedAmong(pack, ["brackets", "creditPoints.resident"])).toEqual([]);
  });
});

describe("invariants", () => {
  const base = () =>
    JSON.parse(readFileSync(join(DATA_ROOT, "2025", "rules.json"), "utf8")) as Record<string, any>;

  it("rejects a pack whose top bracket is closed", () => {
    const bad = base();
    bad.brackets.personalExertion.at(-1).through = 99999999;
    expect(() => parseYearPack(bad)).toThrow(PackError);
  });

  it("rejects brackets that do not ascend", () => {
    const bad = base();
    bad.brackets.personalExertion[1].through = 1;
    expect(() => parseYearPack(bad)).toThrow(PackError);
  });

  it("rejects child points that are not on a quarter", () => {
    const bad = base();
    bad.creditPoints.children.column1["6-17"] = 1.1;
    expect(() => parseYearPack(bad)).toThrow(PackError);
  });

  it("rejects a settlements table that claims to be loaded but is empty", () => {
    const bad = base();
    bad.settlements.status = "loaded";
    expect(() => parseYearPack(bad)).toThrow(PackError);
  });
});
