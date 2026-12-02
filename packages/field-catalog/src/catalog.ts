/**
 * The field catalog of form 135 (spec 6).
 *
 * This is the only place in the codebase where a form field code may appear as
 * a literal; the boundary check enforces that (spec 2.3).
 */
import { z } from "zod";

export const zFieldCode = z.string().regex(/^\d{3}$/, "a field code is three digits");

const zCatalogField = z.object({
  label: z.string(),
  section: z.string(),
  sectionTitle: z.string(),
  formLine: z.number().int().nullable(),
  kind: z.enum(["money", "count", "flag", "date", "code", "account"]),
  role: z.enum(["registered", "partner", "household"]),
  pairCode: zFieldCode.nullable(),
  /** The official explanation of the field, as printed on the form. */
  note: z.string(),
});
export type CatalogField = z.infer<typeof zCatalogField>;

export const zFieldCatalog = z.object({
  schemaVersion: z.literal(1),
  form: z.literal("135"),
  taxYear: z.number().int(),
  status: z.enum(["verified", "unverified"]),
  verifiedOn: z.string(),
  /** Whether the official PDF is a fillable form. It is not (spec 1.2). */
  fillable: z.literal(false),
  fillableNote: z.string(),
  sections: z.record(z.string(), z.string()),
  codes: z.record(zFieldCode, zCatalogField),
  declarations: z.array(z.object({ key: z.string(), label: z.string(), values: z.array(z.string()) })),
  disqualifiers: z.array(z.object({ key: z.string(), label: z.string() })),
  sources: z.array(z.string()),
});
export type FieldCatalog = z.infer<typeof zFieldCatalog>;

export class CatalogError extends Error {}

export function parseCatalog(json: unknown): FieldCatalog {
  const result = zFieldCatalog.safeParse(json);
  if (!result.success) {
    throw new CatalogError(
      `invalid field catalog: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  const catalog = result.data;
  assertCatalogInvariants(catalog);
  return catalog;
}

/** Invariants the schema cannot express. A failure here is a generator bug. */
export function assertCatalogInvariants(catalog: FieldCatalog): void {
  for (const [code, field] of Object.entries(catalog.codes)) {
    if (!(field.section in catalog.sections)) {
      throw new CatalogError(`code ${code}: unknown section ${field.section}`);
    }
    const pair = field.pairCode;
    if (pair === null) {
      if (field.role !== "household") {
        throw new CatalogError(`code ${code}: has no pair but is not a household field`);
      }
      continue;
    }
    const other = catalog.codes[pair];
    if (!other) throw new CatalogError(`code ${code}: pair ${pair} is missing from the catalog`);
    if (other.pairCode !== code) {
      throw new CatalogError(`code ${code}: pair ${pair} points back at ${other.pairCode ?? "null"}`);
    }
    if (field.role === other.role) {
      throw new CatalogError(`codes ${code} and ${pair}: both carry role ${field.role}`);
    }
    if (field.section !== other.section) {
      throw new CatalogError(`codes ${code} and ${pair}: paired across sections`);
    }
  }
}

export function fieldFor(catalog: FieldCatalog, code: string): CatalogField {
  const field = catalog.codes[code];
  if (!field) throw new CatalogError(`code ${code} is not in the ${catalog.taxYear} catalog of form ${catalog.form}`);
  return field;
}

export function hasCode(catalog: FieldCatalog, code: string): boolean {
  return code in catalog.codes;
}

/** Every code, ordered by section then form line, for the copy-out sheet. */
export function codesInFormOrder(catalog: FieldCatalog): string[] {
  const order = Object.keys(catalog.sections);
  return Object.keys(catalog.codes).sort((a, b) => {
    const fa = fieldFor(catalog, a);
    const fb = fieldFor(catalog, b);
    const sa = order.indexOf(fa.section);
    const sb = order.indexOf(fb.section);
    if (sa !== sb) return sa - sb;
    const la = fa.formLine ?? Number.MAX_SAFE_INTEGER;
    const lb = fb.formLine ?? Number.MAX_SAFE_INTEGER;
    if (la !== lb) return la - lb;
    // Registered spouse before partner, so the printed sheet reads like the form.
    if (fa.role !== fb.role) return fa.role === "registered" ? -1 : 1;
    return a.localeCompare(b);
  });
}

/** The code for the other spouse, or null for a household field. */
export function partnerCodeOf(catalog: FieldCatalog, code: string): string | null {
  return fieldFor(catalog, code).pairCode;
}

/** Resolves a code to the role it belongs to. */
export function roleOf(catalog: FieldCatalog, code: string): CatalogField["role"] {
  return fieldFor(catalog, code).role;
}

/** All three-digit codes that could be anchors when reading a form 106. */
export function anchorCodes(catalog: FieldCatalog): Set<string> {
  return new Set(Object.keys(catalog.codes));
}
