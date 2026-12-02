/** Reads the catalog and target maps from data/tax/<year>/. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCatalog, type FieldCatalog } from "./catalog.js";
import { parseTargetMaps, type TargetMaps } from "./targets.js";

export class CatalogLoadError extends Error {}

const catalogCache = new Map<string, FieldCatalog>();
const targetCache = new Map<string, TargetMaps>();

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new CatalogLoadError(`cannot read ${path}`, { cause });
  }
}

export function loadFieldCatalog(year: number, dataRoot: string): FieldCatalog {
  const key = `${dataRoot}::${year}`;
  const hit = catalogCache.get(key);
  if (hit) return hit;
  const catalog = parseCatalog(readJson(join(dataRoot, String(year), "fields.json")));
  if (catalog.taxYear !== year) {
    throw new CatalogLoadError(`the catalog in ${dataRoot}/${year} declares year ${catalog.taxYear}`);
  }
  catalogCache.set(key, catalog);
  return catalog;
}

export function loadTargetMaps(year: number, dataRoot: string): TargetMaps {
  const key = `${dataRoot}::${year}`;
  const hit = targetCache.get(key);
  if (hit) return hit;
  const maps = parseTargetMaps(readJson(join(dataRoot, String(year), "targets.json")));
  if (maps.taxYear !== year) {
    throw new CatalogLoadError(`the target maps in ${dataRoot}/${year} declare year ${maps.taxYear}`);
  }
  // Every mapped code must exist in the catalog of the same year.
  const catalog = loadFieldCatalog(year, dataRoot);
  for (const [fieldKey, slots] of Object.entries(maps.targets.form135)) {
    for (const code of Object.values(slots)) {
      if (!(code in catalog.codes)) {
        throw new CatalogLoadError(`field key "${fieldKey}" maps to code ${code}, which is not in the ${year} catalog`);
      }
    }
  }
  targetCache.set(key, maps);
  return maps;
}

/** Identifies the exact mapping a draft was built against (spec 3.1). */
export function mappingVersionOf(catalog: FieldCatalog, maps: TargetMaps): string {
  return `${catalog.form}.${catalog.taxYear}.c${catalog.schemaVersion}t${maps.schemaVersion}.${catalog.verifiedOn}`;
}

export function clearCatalogCache(): void {
  catalogCache.clear();
  targetCache.clear();
}
