/**
 * Loads and validates year rule packs. Plumbing and invariants only; the
 * calculation lives in rules-engine (spec 2.2).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zYearPack, type YearPack } from "./schema.js";

export class PackError extends Error {}

/** Years for which a verified pack exists on disk. 2020 has no official source. */
export const SUPPORTED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025] as const;
export type SupportedYear = (typeof SUPPORTED_YEARS)[number];

export function isSupportedYear(year: number): year is SupportedYear {
  return (SUPPORTED_YEARS as readonly number[]).includes(year);
}

/** Identifies the exact pack a draft was built against (spec 3.1). */
export function ruleVersionOf(pack: YearPack): string {
  return `${pack.taxYear}.v${pack.schemaVersion}.${pack.verifiedOn}`;
}

/**
 * Invariants that the schema cannot express. A pack that fails any of these is
 * a bug in the generator, not bad user input, so this throws.
 */
export function assertPackInvariants(pack: YearPack): void {
  for (const [name, brackets] of [
    ["personalExertion", pack.brackets.personalExertion],
    ["nonPersonalExertion", pack.brackets.nonPersonalExertion],
  ] as const) {
    const last = brackets[brackets.length - 1];
    if (!last || last.through !== null) {
      throw new PackError(`${pack.taxYear} ${name}: the last bracket must be open ended (through: null)`);
    }
    for (let i = 0; i < brackets.length - 1; i += 1) {
      const top = brackets[i]!.through;
      if (top === null) {
        throw new PackError(`${pack.taxYear} ${name}: only the last bracket may have through: null`);
      }
      const next = brackets[i + 1]!.through;
      if (next !== null && next <= top) {
        throw new PackError(`${pack.taxYear} ${name}: bracket tops must ascend, ${top} then ${next}`);
      }
      if (brackets[i + 1]!.bps < brackets[i]!.bps) {
        throw new PackError(`${pack.taxYear} ${name}: bracket rates must not decrease`);
      }
    }
  }

  const { donations } = pack.creditRates;
  if (donations.min != null && donations.max != null && donations.min >= donations.max) {
    throw new PackError(`${pack.taxYear} donations: minimum must be below maximum`);
  }

  for (const [column, bands] of Object.entries(pack.creditPoints.children)) {
    for (const [band, points] of Object.entries(bands)) {
      if (points < 0) throw new PackError(`${pack.taxYear} children ${column} ${band}: negative points`);
      if (Math.abs(points * 4 - Math.round(points * 4)) > 1e-9) {
        throw new PackError(`${pack.taxYear} children ${column} ${band}: ${points} is not on a quarter point`);
      }
    }
  }

  // "inSettlementsFile" means the list lives in settlements.json beside the
  // pack, which is where it goes now that it runs to hundreds of rows.
  if (pack.settlements.status === "loaded" && pack.settlements.localities === null) {
    throw new PackError(`${pack.taxYear} settlements: status is loaded but no localities are present`);
  }
}

export function parseYearPack(json: unknown): YearPack {
  const result = zYearPack.safeParse(json);
  if (!result.success) {
    throw new PackError(`invalid year pack: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  assertPackInvariants(result.data);
  return result.data;
}

const cache = new Map<string, YearPack>();

/** Reads data/tax/<year>/rules.json. `dataRoot` points at the data/tax directory. */
export function loadYearPack(year: number, dataRoot: string): YearPack {
  const key = `${dataRoot}::${year}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!isSupportedYear(year)) {
    throw new PackError(
      `אין חבילת כללים מאומתת לשנת ${year}. שנים נתמכות: ${SUPPORTED_YEARS.join(", ")}`,
    );
  }
  const path = join(dataRoot, String(year), "rules.json");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (cause) {
    throw new PackError(`cannot read rule pack at ${path}`, { cause });
  }
  const pack = parseYearPack(JSON.parse(raw));
  if (pack.taxYear !== year) {
    throw new PackError(`rule pack at ${path} declares year ${pack.taxYear}`);
  }
  cache.set(key, pack);
  return pack;
}

export function clearPackCache(): void {
  cache.clear();
}

/**
 * Whether a rule key is verified for this year. Prefix matching, so
 * "settlements.localities" in `unverified` also blocks "settlements".
 */
export function isRuleVerified(pack: YearPack, ruleKey: string): boolean {
  return !pack.unverified.some((u) => u === ruleKey || u.startsWith(`${ruleKey}.`) || ruleKey.startsWith(`${u}.`));
}

/** Every unverified rule key that touches any of the given rules. */
export function unverifiedAmong(pack: YearPack, ruleKeys: readonly string[]): string[] {
  return [...new Set(ruleKeys.filter((k) => !isRuleVerified(pack, k)))];
}
