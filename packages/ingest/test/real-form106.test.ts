import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadTargetMaps } from "@tax/field-catalog";
import { detectYearColumns, extractPage, readPdfText } from "@tax/ingest";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DATA_ROOT = join(ROOT, "data", "tax");
const FORM = join(ROOT, "research", "raw", "form106", "mirror_blank.pdf");

/**
 * The official form 106, as the Tax Authority publishes it.
 *
 * Every earlier test ran against a fixture this project wrote, which is a test
 * of our own assumptions. Running the same code over the real document found
 * two faults at once: the form prints the two spouses' codes as one token,
 * "172/158", so a bare three-digit match found nothing at all, and it heads
 * its two columns with words rather than years, so the year detection failed
 * and every value would have come out ambiguous.
 */
describe("the official form 106, read as published", () => {
  const maps = loadTargetMaps(2025, DATA_ROOT);

  it("has a text layer, so a code can be anchored at all", async () => {
    const result = await readPdfText(new Uint8Array(readFileSync(FORM)));
    expect(result.pages.length).toBeGreaterThan(0);
    expect(result.pages.some((p) => p.lines.length > 10)).toBe(true);
  });

  it("finds the codes the form actually prints, as pairs", async () => {
    const result = await readPdfText(new Uint8Array(readFileSync(FORM)));
    const found = new Set<string>();
    for (const page of result.pages) {
      for (const value of extractPage(page, { taxYear: 2025, maps })) found.add(value.sourceCode);
      // The blank form carries no amounts, so read the codes off the words too.
      for (const line of page.lines) {
        for (const word of line.words) {
          const pair = /^(\d{3})\/(\d{3})$/.exec(word.text);
          if (pair) {
            found.add(pair[1]!);
            found.add(pair[2]!);
          }
        }
      }
    }
    // The salary line, the shift line, the withholding line and the pension
    // lines are the ones a refund actually turns on.
    for (const code of ["158", "172", "068", "069", "045", "086", "244", "245", "248", "249"]) {
      expect(found, code).toContain(code);
    }
  });

  it("reads the two year columns from their Hebrew headings", async () => {
    const result = await readPdfText(new Uint8Array(readFileSync(FORM)));
    const withColumns = result.pages.filter((p) => detectYearColumns(p, 2025) !== null);
    expect(withColumns.length).toBeGreaterThan(0);
    const columns = detectYearColumns(withColumns[0]!, 2025)!;
    expect(columns.current).not.toBe(columns.prior);
  });
});

describe("a page laid out the way the official form lays one out", () => {
  const maps = loadTargetMaps(2025, DATA_ROOT);

  it("reads the amounts when the codes are pairs and the headings are words", async () => {
    const { form106Page } = await import("@tax/ingest");
    const page = form106Page(
      [
        { label: "משכורת ותשלומים אחרים", code: "158", current: "120,000.00", prior: "110,000.00" },
        { label: "שכר משמרות בתעשייה", code: "068", current: "9,000.00", prior: null },
        { label: "מס הכנסה שנוכה", code: "042", current: "20,000.00", prior: "18,500.00" },
      ],
      2025,
      1,
      { headings: "hebrew", codes: "pair" },
    );
    const values = extractPage(page, { taxYear: 2025, maps });
    const current = values.filter((v) => v.column === "current");
    expect(current.map((v) => v.sourceCode).sort()).toEqual(["042", "068", "158"]);
    expect(current.every((v) => v.confidence === "matched")).toBe(true);
    expect(values.filter((v) => v.column === "prior").map((v) => v.sourceCode).sort()).toEqual([
      "042",
      "158",
    ]);
  });
});
