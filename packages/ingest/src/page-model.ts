/**
 * The page model the extractor works on: words with positions, grouped into
 * geometric lines (spec 5.1 step 2).
 *
 * Positions are normalised to the page, origin top-left, pages numbered from 1,
 * which is the convention the Evidence type records.
 */

export type Word = {
  text: string;
  /** Normalised to the page: 0 at the left edge, 1 at the right. */
  x0: number;
  x1: number;
  /** Normalised to the page: 0 at the top, 1 at the bottom. */
  y0: number;
  y1: number;
};

export type Line = {
  words: Word[];
  /** Vertical centre of the line, normalised. */
  y: number;
};

export type Page = {
  /** 1-based. */
  number: number;
  lines: Line[];
};

/** Marks that PDF text extraction leaves behind and that must not reach a parser. */
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;

export function normaliseText(text: string): string {
  return text.replace(BIDI_MARKS, "").trim();
}

/**
 * Groups words into lines by vertical overlap rather than by exact y, because a
 * printed form puts a label and its box at slightly different heights.
 *
 * `tolerance` is a fraction of the page height.
 */
export function groupIntoLines(words: readonly Word[], tolerance = 0.006): Line[] {
  const cleaned = words
    .map((w) => ({ ...w, text: normaliseText(w.text) }))
    .filter((w) => w.text !== "");
  if (cleaned.length === 0) return [];

  const sorted = [...cleaned].sort((a, b) => {
    const ay = (a.y0 + a.y1) / 2;
    const by = (b.y0 + b.y1) / 2;
    if (Math.abs(ay - by) > tolerance) return ay - by;
    return a.x0 - b.x0;
  });

  const lines: Line[] = [];
  for (const word of sorted) {
    const centre = (word.y0 + word.y1) / 2;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - centre) <= tolerance) {
      last.words.push(word);
      // Keep the running centre, so a long line does not drift.
      last.y = last.words.reduce((acc, w) => acc + (w.y0 + w.y1) / 2, 0) / last.words.length;
    } else {
      lines.push({ words: [word], y: centre });
    }
  }
  for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}

/** The whole line as text, left to right, for labels and for the raw record. */
export function lineText(line: Line): string {
  return line.words.map((w) => w.text).join(" ");
}

/** Bounding box of a word, in the order the Evidence type stores it. */
export function bboxOf(word: Word): [number, number, number, number] {
  return [word.x0, word.y0, word.x1, word.y1];
}
