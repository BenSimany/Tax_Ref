/**
 * Code-anchored extraction (spec 5.1).
 *
 * The official explanations of form 135 state that the section number in form
 * 106 is the same as the field code in the report. So the anchor is the code
 * itself, which makes extraction independent of the payroll provider's layout.
 *
 * Nothing here ever approves a value. Every result is a proposal with its
 * evidence, and an ambiguous year column stays ambiguous.
 */
import { parseAmount, type Agorot } from "@tax/core-model";
import { resolveTarget, type TargetMaps } from "@tax/field-catalog";
import { bboxOf, lineText, type Line, type Page, type Word } from "./page-model.js";

export type YearColumn = "current" | "prior" | "unknown";

export type ExtractedValue = {
  /** The three-digit code as read off the document. */
  sourceCode: string;
  /** The logical field key the code maps to, or null if the code is not mapped. */
  fieldKey: string | null;
  amount: Agorot;
  page: number;
  bbox: [number, number, number, number];
  label: string;
  raw: string;
  column: YearColumn;
  /** "matched" only when one amount was found and the column is certain. */
  confidence: "matched" | "ambiguous";
  /** Why a result is ambiguous, shown next to the document. */
  reason?: string;
};

const CODE_TOKEN = /^\d{3}$/;
/**
 * The real form prints the two spouses' codes as one token, "172/158".
 *
 * This was found by running the extractor over the official form rather than
 * over a fixture: a bare three-digit code, which is what the fixtures carried,
 * does not appear on the document at all. Which of the two applies depends on
 * whether the holder is the registered spouse, and the document does not know
 * that, so both resolve to the same field key and the role comes from the
 * person the document was imported for.
 */
const CODE_PAIR_TOKEN = /^(\d{3})\/(\d{3})$/;

/** Every three-digit code a token carries, whether bare or as a pair. */
function codesIn(text: string): string[] {
  if (CODE_TOKEN.test(text)) return [text];
  const pair = CODE_PAIR_TOKEN.exec(text);
  return pair ? [pair[1]!, pair[2]!] : [];
}
/**
 * An amount: digits, optional thousands grouping, optional two decimals,
 * optional sign. A bracket must be closed, because the real form is full of
 * footnote markers like "(6" that the text layer leaves half open, and those
 * used to reach the parser and throw.
 */
const AMOUNT_TOKEN =
  /^-?\d{1,3}(,\d{3})+(\.\d{1,2})?-?$|^-?\d+(\.\d{1,2})?-?$|^\(\d{1,3}(,\d{3})*(\.\d{1,2})?\)$/;

/** Maps a form code to the logical field key that writes to it. */
export function codeToFieldKey(maps: TargetMaps): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, slots] of Object.entries(resolveTarget(maps, "form135"))) {
    for (const code of Object.values(slots)) out.set(code, key);
  }
  return out;
}

/** The codes that belong to the registered spouse, or to the household. */
function registeredCodes(maps: TargetMaps): Set<string> {
  const out = new Set<string>();
  for (const slots of Object.values(resolveTarget(maps, "form135"))) {
    const code = "registered" in slots ? slots.registered : slots.household;
    out.add(code);
  }
  return out;
}

/**
 * Finds the x positions of the year column headers.
 *
 * Form 106 prints a column for the tax year and a column for the previous year.
 * A value in the wrong column is a silent error, so when the headers cannot be
 * found every value on the page is marked ambiguous (spec 5.1 step 5).
 */
export function detectYearColumns(
  page: Page,
  taxYear: number,
): { current: number; prior: number } | null {
  const wanted = new Map<string, "current" | "prior">([
    [String(taxYear), "current"],
    [String(taxYear - 1), "prior"],
  ]);
  const found = new Map<"current" | "prior", number>();
  for (const line of page.lines) {
    for (const word of line.words) {
      const which = wanted.get(word.text) ?? headingOf(word.text);
      // Take the first occurrence, which is the header row.
      if (which && !found.has(which)) found.set(which, (word.x0 + word.x1) / 2);
    }
  }
  const current = found.get("current");
  const prior = found.get("prior");
  if (current === undefined || prior === undefined) return null;
  if (Math.abs(current - prior) < 0.02) return null;
  return { current, prior };
}

/**
 * The official form heads its two columns in words, not with the years: the
 * tax year is "שנה שוטפת" and the one before it "שנה קודמת". Payroll systems
 * print the years instead, so both are accepted.
 */
const HEBREW_COLUMN_HEADINGS: readonly (readonly [RegExp, "current" | "prior"])[] = [
  [/שוטפת/, "current"],
  [/קודמת/, "prior"],
];

/** The heading a word carries, if any. The text layer keeps the whole phrase. */
function headingOf(text: string): "current" | "prior" | undefined {
  return HEBREW_COLUMN_HEADINGS.find(([pattern]) => pattern.test(text))?.[1];
}

/** Width of the undecidable band around the midpoint, as a share of the gap. */
const MIDPOINT_BAND = 0.08;

/**
 * Attributes a number to a year column by which side of the midpoint between
 * the two headers it falls on.
 *
 * Amounts are usually right-aligned under their header, so comparing distances
 * to the header centres misattributes long numbers; the midpoint does not care
 * how wide the number is. A number sitting in a narrow band around the midpoint
 * is left unknown, because attributing it to the wrong year is a silent error.
 */
function columnOf(
  word: Word,
  columns: { current: number; prior: number } | null,
): YearColumn {
  if (!columns) return "unknown";
  const centre = (word.x0 + word.x1) / 2;
  const midpoint = (columns.current + columns.prior) / 2;
  const gap = Math.abs(columns.current - columns.prior);
  if (Math.abs(centre - midpoint) <= gap * MIDPOINT_BAND) return "unknown";
  const currentIsLeft = columns.current < columns.prior;
  const onLeft = centre < midpoint;
  return onLeft === currentIsLeft ? "current" : "prior";
}

function amountCandidatesOn(line: Line, codeWord: Word): Word[] {
  return line.words.filter((w) => {
    if (w === codeWord) return false;
    if (!AMOUNT_TOKEN.test(w.text)) return false;
    // A bare three-digit number is more likely another code than an amount.
    if (CODE_TOKEN.test(w.text)) return false;
    // So is the other half of a pair, which the token split may have left over.
    if (CODE_PAIR_TOKEN.test(w.text)) return false;
    return true;
  });
}

export type ExtractOptions = {
  taxYear: number;
  maps: TargetMaps;
  /** Codes to look for. Defaults to every code the target map produces. */
  onlyCodes?: ReadonlySet<string>;
};

/**
 * Extracts values from one page.
 *
 * For each code token, the amount is looked for on the same line first, then on
 * the line below, which is how the official form prints a code above its box.
 */
export function extractPage(page: Page, options: ExtractOptions): ExtractedValue[] {
  const mapping = codeToFieldKey(options.maps);
  const wanted = options.onlyCodes ?? new Set(mapping.keys());
  // A pair names the same row for both spouses. The registered code is taken
  // as the canonical one; which spouse the value belongs to is decided by the
  // person the document was imported for, not by the document.
  const canonical = registeredCodes(options.maps);
  const columns = detectYearColumns(page, options.taxYear);
  const out: ExtractedValue[] = [];

  for (const [index, line] of page.lines.entries()) {
    for (const codeWord of line.words) {
      const inToken = codesIn(codeWord.text).filter((c) => wanted.has(c));
      const code = inToken.find((c) => canonical.has(c)) ?? inToken[0];
      if (code === undefined) continue;

      let source = line;
      let candidates = amountCandidatesOn(line, codeWord);
      let sameLine = true;
      if (candidates.length === 0) {
        const below = page.lines[index + 1];
        if (below) {
          source = below;
          candidates = amountCandidatesOn(below, codeWord);
          sameLine = false;
        }
      }

      const base = {
        sourceCode: code,
        fieldKey: mapping.get(code) ?? null,
        page: page.number,
        label: lineText(line),
      };

      if (candidates.length === 0) {
        // The code is on the page but no amount could be read. Left out rather
        // than turned into a zero; the user types it in instead.
        continue;
      }

      // A form 106 row carries one amount per year column, so the amounts are
      // grouped by the column they sit in and each column yields its own value.
      const byColumn = new Map<YearColumn, Word[]>();
      for (const word of candidates) {
        const column = columnOf(word, columns);
        const bucket = byColumn.get(column);
        if (bucket) bucket.push(word);
        else byColumn.set(column, [word]);
      }

      for (const [column, inColumn] of byColumn) {
        const reasons: string[] = [];
        if (column === "unknown") {
          reasons.push(
            columns === null
              ? "לא נמצאו כותרות עמודות השנה, ולכן לא ניתן לקבוע לאיזו שנה הסכום שייך"
              : "הסכום ממוקם בין עמודות השנה",
          );
        }
        if (!sameLine) reasons.push("הסכום נקרא מהשורה שמתחת לקוד");
        if (inColumn.length > 1) {
          reasons.push(`נמצאו ${inColumn.length} סכומים אפשריים לקוד ${codeWord.text} באותה עמודה`);
        }
        // When a column holds more than one number, the nearest to the code is
        // reported, flagged, and never offered for approval.
        const word = inColumn.reduce((best, w) =>
          Math.abs(w.x0 - codeWord.x0) < Math.abs(best.x0 - codeWord.x0) ? w : best,
        );
        out.push({
          ...base,
          amount: safeParse(word.text),
          bbox: bboxOf(word),
          raw: word.text,
          column,
          confidence: reasons.length === 0 ? "matched" : "ambiguous",
          ...(reasons.length === 0 ? {} : { reason: reasons.join("; ") }),
        });
      }
    }
  }
  return out;
}

function safeParse(raw: string): Agorot {
  // The token already matched AMOUNT_TOKEN, so this cannot be a silent misread.
  return parseAmount(raw);
}

export function extractDocument(pages: readonly Page[], options: ExtractOptions): ExtractedValue[] {
  return pages.flatMap((page) => extractPage(page, options));
}

/**
 * Values that may be offered for approval: current year column, one clear
 * amount, and a code that maps to a known field. Everything else goes to the
 * review queue instead (spec 5.2).
 */
export function partitionForReview(values: readonly ExtractedValue[]): {
  readyForApproval: ExtractedValue[];
  needsDecision: ExtractedValue[];
} {
  const readyForApproval: ExtractedValue[] = [];
  const needsDecision: ExtractedValue[] = [];
  for (const value of values) {
    const ready = value.confidence === "matched" && value.column === "current" && value.fieldKey !== null;
    (ready ? readyForApproval : needsDecision).push(value);
  }
  return { readyForApproval, needsDecision };
}
