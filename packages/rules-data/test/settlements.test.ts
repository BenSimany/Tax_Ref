import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toExactString } from "@tax/core-model";
import {
  loadSettlements,
  loadYearPack,
  parseSettlements,
  searchSettlements,
  SettlementsError,
} from "@tax/rules-data";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025] as const;

describe("the favoured settlements table", () => {
  for (const year of YEARS) {
    it(`${year} loads, and every row carries a rate and a ceiling`, () => {
      const table = loadSettlements(year, DATA_ROOT);
      expect(table.taxYear).toBe(year);
      expect(table.status).toBe("verified");
      // Around 480 settlements in every year; well under that means the parse
      // dropped pages, which has happened and must not pass silently.
      expect(table.rows.length).toBeGreaterThan(380);
      for (const row of table.rows) {
        expect(row.name.length, row.name).toBeGreaterThan(1);
        if (row.splitPeriod) {
          // No single rate for the year, and the appendix is named instead.
          expect(row.discountBps, row.name).toBeNull();
          expect(row.appendix, row.name).toBeTruthy();
        } else {
          expect(row.discountBps, row.name).toBeGreaterThan(0);
          expect(Number(row.incomeCeiling), row.name).toBeGreaterThan(0);
        }
      }
    });
  }

  it("agrees with the tier table the rule pack was built from", () => {
    // Chapter E prints the distinct (rate, ceiling) pairs and chapter H prints
    // one row per settlement. They were read separately, so comparing them is a
    // real check and not a tautology.
    const pack = loadYearPack(2025, DATA_ROOT);
    const fromChapterE = new Set(pack.settlements.tiers.map((t) => `${t.bps}/${t.incomeCeiling}`));
    const fromChapterH = new Set(
      loadSettlements(2025, DATA_ROOT)
        .rows.filter((r) => !r.splitPeriod)
        .map((r) => `${r.discountBps}/${r.incomeCeiling}`),
    );
    expect([...fromChapterH].sort()).toEqual([...fromChapterE].sort());
  });

  it("keeps 2025 at the rates the booklet prints", () => {
    const table = loadSettlements(2025, DATA_ROOT);
    const ortal = table.rows.find((r) => r.name === "אורטל");
    expect(ortal?.discountBps).toBe(1200);
    expect(toExactString(ortal!.incomeCeiling)).toBe("213240.00");
  });

  it("records a settlement that joined part-way through the year", () => {
    const shizaf = loadSettlements(2021, DATA_ROOT).rows.find((r) => r.name === "שיזף");
    expect(shizaf?.effectiveFrom).toBe("2021-04-08");
    expect(shizaf?.symbol).toBe(1378);
  });

  it("keeps the appendix settlements in the list, without inventing one rate", () => {
    // 2021 and 2023 print appendices of settlements the main chapter leaves
    // out, each with two rate columns for two parts of the year. Dropping them
    // would tell a resident of one that the settlement is not favoured at all.
    const sanan2023 = loadSettlements(2023, DATA_ROOT).rows.find((r) => r.name === "אבו סנאן");
    expect(sanan2023?.splitPeriod).toBe(true);
    expect(sanan2023?.discountBps).toBeNull();
    expect(sanan2023?.appendix).toContain("256");
    expect(loadSettlements(2021, DATA_ROOT).rows.filter((r) => r.splitPeriod).length).toBe(87);
    expect(loadSettlements(2025, DATA_ROOT).rows.some((r) => r.splitPeriod)).toBe(false);
  });

  it("carries the ceiling code the form asks for, for every settlement", () => {
    // The booklet does not print it; it was read from the settlement wizard of
    // the official simulator and joined on the rate and ceiling.
    for (const year of YEARS) {
      const table = loadSettlements(year, DATA_ROOT);
      const missing = table.rows.filter((r) => !r.splitPeriod && r.ceilingCode === null);
      expect(missing.map((r) => r.name), String(year)).toEqual([]);
    }
    expect(loadSettlements(2025, DATA_ROOT).rows.find((r) => r.name === "אופקים")?.ceilingCode).toBe("13");
  });

  it("finds a settlement by part of its name, ignoring punctuation", () => {
    const table = loadSettlements(2025, DATA_ROOT);
    expect(searchSettlements(table, "אורט").map((r) => r.name)).toContain("אורטל");
    expect(searchSettlements(table, "אלרום").map((r) => r.name)).toContain("אל -רום");
    // One letter matches most of the list, so it is not treated as a search.
    expect(searchSettlements(table, "א")).toEqual([]);
  });

  it("refuses a table that did not parse cleanly", () => {
    const raw = JSON.parse(readFileSync(join(DATA_ROOT, "2025", "settlements.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(() => parseSettlements({ ...raw, unparsedLines: ["7% משהו"] })).toThrow(SettlementsError);
  });

  it("refuses a table whose count disagrees with its rows", () => {
    const raw = JSON.parse(readFileSync(join(DATA_ROOT, "2025", "settlements.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(() => parseSettlements({ ...raw, count: 1 })).toThrow(SettlementsError);
  });
});
