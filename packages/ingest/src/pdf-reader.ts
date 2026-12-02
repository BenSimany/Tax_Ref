/**
 * Reads a PDF into the page model, using PDF.js for text and positions.
 *
 * Local only. PDF.js is told not to fetch anything: no remote fonts, no network
 * at all, which is what keeps the "no outgoing connections" rule true (spec 9).
 */
import type { Page, Word } from "./page-model.js";

export class PdfReadError extends Error {}

export type PdfTextResult = {
  pages: Page[];
  /** True when at least one page produced no text, which means a scan. */
  hasPagesWithoutText: boolean;
};

type TextItem = { str: string; transform: number[]; width: number; height: number };

/**
 * Reads the text layer. A page with no text layer is a scan: it comes back with
 * no lines, and the caller must offer manual entry rather than guess (spec 5.3).
 */
export async function readPdfText(data: Uint8Array): Promise<PdfTextResult> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs
    .getDocument({
      data,
      // Everything off: no fetching, no eval, no worker that could load code.
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      useWorkerFetch: false,
      standardFontDataUrl: undefined,
    })
    .promise;

  try {
    const pages: Page[] = [];
    let hasPagesWithoutText = false;

    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const words: Word[] = [];

      for (const raw of content.items as unknown as TextItem[]) {
        if (typeof raw.str !== "string" || raw.str.trim() === "") continue;
        // transform is [a, b, c, d, e, f]; e and f are the position in PDF space,
        // whose origin is bottom-left, so y is flipped to a top-left origin.
        const x = raw.transform[4] ?? 0;
        const yBottom = raw.transform[5] ?? 0;
        const height = raw.height || Math.abs(raw.transform[3] ?? 0);
        const x0 = x / viewport.width;
        const x1 = (x + (raw.width || 0)) / viewport.width;
        const y1 = (viewport.height - yBottom) / viewport.height;
        const y0 = (viewport.height - yBottom - height) / viewport.height;
        words.push({ text: raw.str, x0, x1, y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
      }

      if (words.length === 0) hasPagesWithoutText = true;
      const { groupIntoLines } = await import("./page-model.js");
      pages.push({ number, lines: groupIntoLines(words) });
      page.cleanup();
    }
    return { pages, hasPagesWithoutText };
  } catch (cause) {
    throw new PdfReadError("cannot read the text layer of this PDF", { cause });
  } finally {
    await doc.destroy();
  }
}

/**
 * Whether this document can be extracted at all. A scan with no text layer and
 * no OCR engine means manual entry, which the first version always offers.
 */
export function extractability(result: PdfTextResult): "text" | "scan" | "mixed" {
  const withText = result.pages.filter((p) => p.lines.length > 0).length;
  if (withText === 0) return "scan";
  if (withText < result.pages.length) return "mixed";
  return "text";
}
