/**
 * The list of "favoured settlements" for a tax year, with each one's discount
 * rate and income ceiling, read from chapter H of that year's official
 * deductions booklet.
 *
 * The list is data the user needs in order to FILL the form: fields 093/193
 * take the rate, a ceiling code and a number of months. It is deliberately not
 * enough to COMPUTE with - how the discount is applied to the tax has not been
 * verified - so the engine still refuses an estimate for a settlement resident.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { agorot, type Agorot, type Bps } from "@tax/core-model";

export class SettlementsError extends Error {}

const zSettlement = z.object({
  name: z.string().min(1),
  discountBps: z.number().int().positive(),
  incomeCeiling: z.number().int().positive(),
  /** The settlement symbol, printed in some years only. */
  symbol: z.number().int().positive().optional(),
  /** The "ceiling code" fields 093/193 ask for, from the official wizard. */
  ceilingCode: z.string().optional(),
  /** Set when the settlement joined the list part-way through the year. */
  effectiveFrom: z.string().optional(),
});

const zSettlements = z.object({
  schemaVersion: z.literal(1),
  taxYear: z.number().int(),
  status: z.enum(["verified", "partial"]),
  source: z.string(),
  count: z.number().int(),
  settlements: z.array(zSettlement),
  specialCeilingCodes: z.record(z.string(), z.unknown()).optional(),
  /**
   * Settlements the main chapter does not list at all, which appear only in an
   * appendix with two rates for two parts of the year.
   */
  splitPeriodSettlements: z.array(z.object({ name: z.string().min(1), appendix: z.string() })),
  settlementsAlsoInAnAppendix: z.array(z.string()),
  splitPeriodNote: z.string(),
  appendices: z.array(z.object({ heading: z.string(), settlements: z.array(z.string()) })),
  unparsedLines: z.array(z.string()),
  offTierRows: z.array(z.unknown()),
});

export type SettlementRow = {
  name: string;
  /** Null for a settlement whose rate changed inside the year. */
  discountBps: Bps | null;
  incomeCeiling: Agorot | null;
  symbol: number | null;
  /** The code the form asks for beside the rate. Null for an appendix row. */
  ceilingCode: string | null;
  effectiveFrom: string | null;
  /**
   * True when the booklet gives this settlement two rates for two parts of the
   * year. The rate and ceiling are then null on purpose: there is no single
   * figure for the year, and the appendix has to be read.
   */
  splitPeriod: boolean;
  /** The appendix heading, for a split-period settlement. */
  appendix: string | null;
};

export type SettlementTable = {
  taxYear: number;
  status: "verified" | "partial";
  source: string;
  rows: readonly SettlementRow[];
  splitPeriodNote: string;
};

export function parseSettlements(json: unknown): SettlementTable {
  const result = zSettlements.safeParse(json);
  if (!result.success) {
    throw new SettlementsError(
      `invalid settlements table: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  const doc = result.data;
  if (doc.count !== doc.settlements.length) {
    throw new SettlementsError(`settlements count ${doc.count} does not match ${doc.settlements.length} rows`);
  }
  if (doc.unparsedLines.length > 0) {
    throw new SettlementsError(
      `settlements table for ${doc.taxYear} has ${doc.unparsedLines.length} lines that were not read`,
    );
  }
  const seen = new Set<string>();
  const rows: SettlementRow[] = [];
  for (const row of doc.settlements) {
    if (seen.has(row.name)) throw new SettlementsError(`settlement ${row.name} appears twice`);
    seen.add(row.name);
    rows.push({
      name: row.name,
      discountBps: row.discountBps as Bps,
      incomeCeiling: agorot(row.incomeCeiling),
      symbol: row.symbol ?? null,
      ceilingCode: row.ceilingCode ?? null,
      effectiveFrom: row.effectiveFrom ?? null,
      splitPeriod: false,
      appendix: null,
    });
  }
  // Appendix-only settlements belong in the same list. Leaving them out would
  // tell a resident of one that their settlement is not favoured at all.
  for (const row of doc.splitPeriodSettlements) {
    if (seen.has(row.name)) throw new SettlementsError(`settlement ${row.name} appears twice`);
    seen.add(row.name);
    rows.push({
      name: row.name,
      discountBps: null,
      incomeCeiling: null,
      symbol: null,
      ceilingCode: null,
      effectiveFrom: null,
      splitPeriod: true,
      appendix: row.appendix,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "he"));
  return {
    taxYear: doc.taxYear,
    status: doc.status,
    source: doc.source,
    rows,
    splitPeriodNote: doc.splitPeriodNote,
  };
}

const cache = new Map<string, SettlementTable>();

export function loadSettlements(year: number, dataRoot: string): SettlementTable {
  const key = `${dataRoot}::${year}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const path = join(dataRoot, String(year), "settlements.json");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (cause) {
    throw new SettlementsError(`cannot read the settlements table at ${path}`, { cause });
  }
  const table = parseSettlements(JSON.parse(raw));
  if (table.taxYear !== year) {
    throw new SettlementsError(`settlements table at ${path} is for ${table.taxYear}`);
  }
  cache.set(key, table);
  return table;
}

/**
 * Finds settlements whose name contains the query. Hebrew names are written
 * with and without a hyphen and with different spellings of the same sound, so
 * this is a plain substring search over a normalised name and the caller is
 * expected to show the matches for the user to choose from, never to pick one.
 */
export function searchSettlements(table: SettlementTable, query: string, limit = 20): SettlementRow[] {
  const needle = normalise(query);
  // One letter matches most of the list, which is not a search result.
  if (needle.length < 2) return [];
  return table.rows.filter((row) => normalise(row.name).includes(needle)).slice(0, limit);
}

function normalise(name: string): string {
  return name.replace(/[\s"'`״׳()\-–־]/g, "");
}
