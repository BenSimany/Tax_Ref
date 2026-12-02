/**
 * Builds pages from a plain text grid, so the extractor can be tested against
 * known layouts without a binary fixture. Golden tests against real payroll
 * output are a separate, open item (spec 10.3).
 *
 * The grid is written left to right in the order the words appear on the page;
 * columns are separated by two or more spaces, which is what pdftotext -layout
 * produces and what a printed form looks like.
 */
import { groupIntoLines, type Page, type Word } from "./page-model.js";

export type GridOptions = {
  pageNumber?: number;
  /** Characters per line, used to turn a column index into a normalised x. */
  columns?: number;
};

/**
 * Turns a text block into a page. Each text line becomes one geometric line,
 * and each run of non-space characters becomes a word whose x comes from its
 * column position.
 */
export function pageFromGrid(text: string, options: GridOptions = {}): Page {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const width = options.columns ?? Math.max(1, ...lines.map((l) => l.length));
  const height = Math.max(1, lines.length);
  const words: Word[] = [];

  for (const [row, line] of lines.entries()) {
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      words.push({
        text: match[0],
        x0: start / width,
        x1: end / width,
        // Each row gets a band of the page, with a small gap so rows do not merge.
        y0: (row + 0.1) / height,
        y1: (row + 0.9) / height,
      });
    }
  }

  // A tolerance below one row height, so distinct rows never group together.
  return { number: options.pageNumber ?? 1, lines: groupIntoLines(words, 0.4 / height) };
}

export function pagesFromGrids(texts: readonly string[], options: GridOptions = {}): Page[] {
  return texts.map((text, index) => pageFromGrid(text, { ...options, pageNumber: index + 1 }));
}

export type Form106Row = {
  label: string;
  /** The section number, which is the same as the field code in form 135. */
  code: string;
  /** As printed, e.g. "120,000". null leaves the cell blank. */
  current: string | null;
  prior: string | null;
};

const LABEL_WIDTH = 34;
const CODE_AT = 36;
const CURRENT_RIGHT = 56;
const PRIOR_RIGHT = 72;

function placeRight(line: string[], text: string, rightEdge: number): void {
  const start = rightEdge - text.length;
  for (const [i, ch] of [...text].entries()) line[start + i] = ch;
}

function placeLeft(line: string[], text: string, start: number): void {
  for (const [i, ch] of [...text].entries()) line[start + i] = ch;
}

/**
 * Lays out a form 106 the way a payroll system prints it: a label, the section
 * number, and one right-aligned amount per year column under its header.
 *
 * Right alignment matters: it is what the real documents do, and it is what the
 * column attribution has to cope with.
 */
export type Form106Style = {
  /**
   * How the columns are headed. The official form uses words; payroll systems
   * print the years. Both are real and both must keep working.
   */
  headings?: "years" | "hebrew";
  /** The official form prints the pair, "172/158". A bare code is also seen. */
  codes?: "bare" | "pair";
};

export function form106Page(
  rows: readonly Form106Row[],
  taxYear: number,
  pageNumber = 1,
  style: Form106Style = {},
): Page {
  const width = PRIOR_RIGHT + 2;
  const blank = () => Array.from({ length: width }, () => " ");

  const header = blank();
  if (style.headings === "hebrew") {
    placeRight(header, "עבור שנה שוטפת", CURRENT_RIGHT);
    placeRight(header, "עבור שנה קודמת", PRIOR_RIGHT);
  } else {
    placeRight(header, String(taxYear), CURRENT_RIGHT);
    placeRight(header, String(taxYear - 1), PRIOR_RIGHT);
  }

  const lines = [header.join("")];
  for (const row of rows) {
    const line = blank();
    placeLeft(line, row.label.slice(0, LABEL_WIDTH), 0);
    placeLeft(line, style.codes === "pair" ? pairFor(row.code) : row.code, CODE_AT);
    if (row.current !== null) placeRight(line, row.current, CURRENT_RIGHT);
    if (row.prior !== null) placeRight(line, row.prior, PRIOR_RIGHT);
    lines.push(line.join(""));
  }
  return pageFromGrid(lines.join("\n"), { pageNumber, columns: width });
}

/**
 * The partner-and-registered pair the real form prints beside a row. The
 * fixture only needs it to look like the document, so the partner code is a
 * stand-in and the test asserts on the code it asked for.
 */
function pairFor(code: string): string {
  const partner = String((Number(code) + 14) % 1000).padStart(3, "0");
  return `${partner}/${code}`;
}
