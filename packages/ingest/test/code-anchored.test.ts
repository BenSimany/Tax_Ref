import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toExactString } from "@tax/core-model";
import { loadTargetMaps } from "@tax/field-catalog";
import {
  codeToFieldKey,
  detectYearColumns,
  extractDocument,
  extractPage,
  form106Page,
  groupIntoLines,
  lineText,
  normaliseText,
  pageFromGrid,
  pagesFromGrids,
  partitionForReview,
} from "@tax/ingest";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const maps = loadTargetMaps(2025, DATA_ROOT);
const opts = { taxYear: 2025, maps };

/**
 * A form 106 as a payroll system prints it: a year header row, then one row per
 * section with its code and a right-aligned amount under each year column.
 *
 * Right alignment is what the real documents do, and it is what the column
 * attribution has to cope with.
 */
const FORM_106_ROWS = [
  { label: "סך כל התשלומים החייבים במס", code: "158", current: "120,000", prior: "95,000" },
  { label: "מס הכנסה שנוכה", code: "042", current: "9,000", prior: "7,400" },
  { label: "תשלומים לקצבה כעמית שכיר", code: "045", current: "4,800", prior: "4,200" },
  { label: "הכנסה מבוטחת", code: "244", current: "118,000", prior: "94,000" },
  { label: "הפקדות המעביד לקופת גמל", code: "248", current: "8,260", prior: "6,580" },
] as const;

describe("the page model", () => {
  it("strips the bidi marks that PDF extraction leaves behind", () => {
    expect(normaliseText("‫120,000‬")).toBe("120,000");
    expect(normaliseText("  ‏158 ")).toBe("158");
  });

  it("groups words into lines by vertical overlap, not exact position", () => {
    const lines = groupIntoLines([
      { text: "a", x0: 0.1, x1: 0.2, y0: 0.10, y1: 0.12 },
      { text: "b", x0: 0.3, x1: 0.4, y0: 0.104, y1: 0.124 },
      { text: "c", x0: 0.1, x1: 0.2, y0: 0.30, y1: 0.32 },
    ]);
    expect(lines).toHaveLength(2);
    expect(lineText(lines[0]!)).toBe("a b");
  });

  it("orders words left to right within a line", () => {
    const page = pageFromGrid("zebra   alpha");
    expect(lineText(page.lines[0]!)).toBe("zebra alpha");
  });
});

describe("mapping a code to a field key", () => {
  it("covers both spouses and the household codes", () => {
    const mapping = codeToFieldKey(maps);
    expect(mapping.get("158")).toBe("salary");
    expect(mapping.get("172")).toBe("salary");
    expect(mapping.get("042")).toBe("withheldSalaryTax");
    expect(mapping.get("250")).toBe("socialInsuranceDirect");
    expect(mapping.get("194")).toBe("socialInsuranceAsEmployeeNotIn106");
  });
});

describe("year column detection", () => {
  it("finds the two column headers", () => {
    const columns = detectYearColumns(form106Page(FORM_106_ROWS, 2025), 2025);
    expect(columns).not.toBeNull();
    expect(columns!.current).toBeLessThan(columns!.prior);
  });

  it("returns null when the headers are not on the page", () => {
    const page = pageFromGrid("סך כל התשלומים   158   120,000");
    expect(detectYearColumns(page, 2025)).toBeNull();
  });
});

describe("code-anchored extraction", () => {
  const page = form106Page(FORM_106_ROWS, 2025);
  const values = extractPage(page, opts);
  const byCodeAndColumn = (code: string, column: string) =>
    values.find((v) => v.sourceCode === code && v.column === column);

  it("reads every mapped code on the page, in both year columns", () => {
    expect(values.filter((v) => v.sourceCode === "158")).toHaveLength(2);
    expect(toExactString(byCodeAndColumn("158", "current")!.amount)).toBe("120000.00");
    expect(toExactString(byCodeAndColumn("158", "prior")!.amount)).toBe("95000.00");
  });

  it("maps each code to its field key", () => {
    expect(byCodeAndColumn("158", "current")!.fieldKey).toBe("salary");
    expect(byCodeAndColumn("042", "current")!.fieldKey).toBe("withheldSalaryTax");
    expect(byCodeAndColumn("045", "current")!.fieldKey).toBe("employeePensionCredit");
  });

  it("records the evidence needed to show the user where the value came from", () => {
    const value = byCodeAndColumn("042", "current")!;
    expect(value.page).toBe(1);
    expect(value.raw).toBe("9,000");
    expect(value.label).toContain("מס הכנסה שנוכה");
    expect(value.bbox).toHaveLength(4);
    expect(value.bbox[0]).toBeGreaterThan(0);
  });

  it("marks the current column matched and the prior column as a value to decide on", () => {
    expect(byCodeAndColumn("158", "current")!.confidence).toBe("matched");
    expect(byCodeAndColumn("158", "prior")!.confidence).toBe("matched");
    // Both are "matched" as reads, but only the current year may be offered for
    // approval; the prior-year column goes to the review queue.
    const { readyForApproval, needsDecision } = partitionForReview(values);
    expect(readyForApproval.every((v) => v.column === "current")).toBe(true);
    expect(needsDecision.every((v) => v.column !== "current" || v.confidence !== "matched")).toBe(true);
    expect(readyForApproval).toHaveLength(5);
    expect(needsDecision).toHaveLength(5);
  });

  it("never approves anything by itself", () => {
    // Nothing in the extractor's output says "approved": that is the user's act.
    for (const value of values) {
      expect(["matched", "ambiguous"]).toContain(value.confidence);
    }
  });
});

describe("the cases that must not become a silent error", () => {
  it("marks every value ambiguous when the year headers are missing", () => {
    const page = pageFromGrid("סך כל התשלומים החייבים במס    158    120,000");
    const values = extractPage(page, opts);
    expect(values).toHaveLength(1);
    expect(values[0]!.confidence).toBe("ambiguous");
    expect(values[0]!.column).toBe("unknown");
    expect(values[0]!.reason).toContain("עמודות השנה");
    expect(partitionForReview(values).readyForApproval).toHaveLength(0);
  });

  it("marks a value ambiguous when several amounts could belong to the code", () => {
    const page = pageFromGrid(
      [
        "                               2025      2024",
        "שכר   158   120,000   12   3,000",
      ].join("\n"),
    );
    const value = extractPage(page, opts).find((v) => v.sourceCode === "158")!;
    expect(value.confidence).toBe("ambiguous");
    expect(value.reason).toContain("סכומים אפשריים");
  });

  it("marks a value ambiguous when it is read from the line below the code", () => {
    const page = pageFromGrid(
      ["                      2025      2024", "שכר חייב   158", "           120,000   95,000"].join("\n"),
    );
    const values = extractPage(page, opts);
    expect(values.length).toBeGreaterThan(0);
    expect(values[0]!.confidence).toBe("ambiguous");
    expect(values[0]!.reason).toContain("השורה שמתחת");
  });

  it("skips a code with no amount rather than inventing a zero", () => {
    const page = pageFromGrid(["                  2025     2024", "שכר חייב   158"].join("\n"));
    expect(extractPage(page, opts)).toHaveLength(0);
  });

  it("does not mistake a bare three-digit number for an amount", () => {
    // 158 and 042 next to each other: neither becomes the other's value.
    const page = pageFromGrid(["             2025    2024", "שכר  158  042"].join("\n"));
    expect(extractPage(page, opts)).toHaveLength(0);
  });

  it("reads an amount with a decimal part exactly", () => {
    const page = pageFromGrid(["                  2025       2024", "שכר   158   13,435.20   1.50"].join("\n"));
    const value = extractPage(page, opts).find((v) => v.column === "current")!;
    expect(toExactString(value.amount)).toBe("13435.20");
  });

  it("reads a negative amount in the forms a document prints it", () => {
    for (const [printed, expected] of [
      ["-2,098.80", "-2098.80"],
      ["(2,098.80)", "-2098.80"],
      ["2,098.80-", "-2098.80"],
    ] as const) {
      const page = pageFromGrid(["                  2025        2024", `שכר   158   ${printed}    0`].join("\n"));
      const value = extractPage(page, opts).find((v) => v.column === "current")!;
      expect(toExactString(value.amount), printed).toBe(expected);
    }
  });

  it("reads an approved zero as a zero, not as nothing", () => {
    const page = pageFromGrid(["                 2025   2024", "שכר   158   0   0"].join("\n"));
    const value = extractPage(page, opts).find((v) => v.column === "current")!;
    expect(toExactString(value.amount)).toBe("0.00");
  });

  it("ignores a code that no field key maps to", () => {
    // 116 is in the catalog, the deduction for investing in oil exploration,
    const page = pageFromGrid(["                 2025      2024", "נפט   116   1,000   900"].join("\n"));
    expect(extractPage(page, opts)).toHaveLength(0);
  });
});

describe("multi-page documents", () => {
  it("records which page each value came from", () => {
    const pages = pagesFromGrids([
      ["             2025     2024", "שכר   158   70,000   60,000"].join("\n"),
      ["             2025    2024", "ניכוי   042   5,000   4,000"].join("\n"),
    ]);
    const values = extractDocument(pages, opts);
    expect(values.find((v) => v.sourceCode === "158")!.page).toBe(1);
    expect(values.find((v) => v.sourceCode === "042")!.page).toBe(2);
  });

  it("keeps two employers as two separate reads, to be summed later", () => {
    const pages = pagesFromGrids([
      ["             2025     2024", "שכר   158   70,000   0"].join("\n"),
      ["             2025     2024", "שכר   158   50,000   0"].join("\n"),
    ]);
    const current = extractDocument(pages, opts).filter((v) => v.column === "current");
    expect(current.map((v) => toExactString(v.amount))).toEqual(["70000.00", "50000.00"]);
  });
});
