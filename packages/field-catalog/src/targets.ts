/**
 * Target maps (spec 6.2).
 *
 * Two configurations, one summation rule. The simulator map inherits from the
 * printed-form map through `extends` + `exclude` + `overrides`, so there is no
 * second code path and no duplicated aggregation.
 */
import { z } from "zod";
import { ZERO, add, type Agorot, type FieldState } from "@tax/core-model";
import { zFieldCode } from "./catalog.js";

export const FIELD_PROFILES = ["simple", "review", "blocked"] as const;
export type FieldProfile = (typeof FIELD_PROFILES)[number];

const zFieldDef = z.object({
  label: z.string(),
  scope: z.enum(["person", "household"]),
  kind: z.enum(["money", "count", "flag", "date", "code", "account"]),
  /** sum: several documents add up. single: exactly one value. review: shown, never computed. */
  aggregation: z.enum(["sum", "single", "review"]),
  profile: z.enum(FIELD_PROFILES),
  min: z.number().int().optional(),
  /**
   * For income taxed at its own flat rate rather than on the bracket ladder.
   * The rate lives with the field, so the engine is handed (amount, rate)
   * pairs and never has to know a form code.
   */
  rateBps: z.number().int().positive().optional(),
  /** Interest from a deposit or savings plan, which section 125D gives relief on. */
  depositInterest: z.boolean().optional(),
  sourceDocuments: z.array(z.string()),
});
export type FieldDef = z.infer<typeof zFieldDef>;

const zCodeSlots = z.union([
  z.object({ household: zFieldCode }),
  z.object({ registered: zFieldCode, partner: zFieldCode }),
]);
export type CodeSlots = z.infer<typeof zCodeSlots>;

export const zTargetMaps = z.object({
  schemaVersion: z.literal(1),
  taxYear: z.number().int(),
  form: z.literal("135"),
  fields: z.record(z.string(), zFieldDef),
  targets: z.object({
    form135: z.record(z.string(), zCodeSlots),
    simulator: z.object({
      extends: z.literal("form135"),
      exclude: z.array(z.string()),
      overrides: z.record(z.string(), zCodeSlots),
    }),
  }),
  notes: z.array(z.string()).optional(),
});
export type TargetMaps = z.infer<typeof zTargetMaps>;

export type TargetName = "form135" | "simulator";

export class TargetError extends Error {}

export function parseTargetMaps(json: unknown): TargetMaps {
  const result = zTargetMaps.safeParse(json);
  if (!result.success) {
    throw new TargetError(
      `invalid target maps: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  const maps = result.data;
  assertTargetInvariants(maps);
  return maps;
}

/**
 * One producer per code (spec 6.2). Two field keys writing the same code would
 * let a value be counted twice, so this is a hard error.
 */
export function assertTargetInvariants(maps: TargetMaps): void {
  for (const name of ["form135", "simulator"] as const) {
    const resolved = resolveTarget(maps, name);
    const producers = new Map<string, string>();
    for (const [key, slots] of Object.entries(resolved)) {
      for (const code of Object.values(slots)) {
        const existing = producers.get(code);
        if (existing) {
          throw new TargetError(`${name}: code ${code} is produced by both "${existing}" and "${key}"`);
        }
        producers.set(code, key);
      }
    }
  }
  for (const key of Object.keys(maps.targets.form135)) {
    if (!(key in maps.fields)) throw new TargetError(`form135 maps unknown field key "${key}"`);
  }
  for (const key of maps.targets.simulator.exclude) {
    if (!(key in maps.targets.form135)) throw new TargetError(`simulator excludes unknown field key "${key}"`);
  }
  for (const [key, slots] of Object.entries(maps.fields)) {
    if (!(key in maps.targets.form135)) throw new TargetError(`field key "${key}" has no code in form135`);
    const mapped = maps.targets.form135[key]!;
    const isHousehold = "household" in mapped;
    if (isHousehold !== (slots.scope === "household")) {
      throw new TargetError(`field key "${key}": scope ${slots.scope} does not match its code slots`);
    }
  }
}

/** Resolves a named target to a flat map of field key to code slots. */
export function resolveTarget(maps: TargetMaps, name: TargetName): Record<string, CodeSlots> {
  if (name === "form135") return { ...maps.targets.form135 };
  const { exclude, overrides } = maps.targets.simulator;
  const resolved: Record<string, CodeSlots> = {};
  for (const [key, slots] of Object.entries(maps.targets.form135)) {
    if (exclude.includes(key)) continue;
    resolved[key] = overrides[key] ?? slots;
  }
  for (const [key, slots] of Object.entries(overrides)) {
    resolved[key] = slots;
  }
  return resolved;
}

export function fieldDef(maps: TargetMaps, key: string): FieldDef {
  const def = maps.fields[key];
  if (!def) throw new TargetError(`unknown field key "${key}"`);
  return def;
}

/** The code a field key writes to for a given role. */
export function codeFor(
  maps: TargetMaps,
  name: TargetName,
  key: string,
  role: "registered" | "partner" | "household",
): string | null {
  const slots = resolveTarget(maps, name)[key];
  if (!slots) return null;
  if ("household" in slots) return role === "household" ? slots.household : null;
  return role === "household" ? null : slots[role];
}

/** Field keys whose presence must block the estimate (spec 7.3). */
export function blockingFieldKeys(maps: TargetMaps): string[] {
  return Object.entries(maps.fields)
    .filter(([, def]) => def.profile === "blocked")
    .map(([key]) => key);
}

export type ApprovedValue = {
  fieldKey: string;
  role: "registered" | "partner" | "household";
  amount: Agorot;
  candidateId: string;
};

export type DerivedTargetValue = {
  code: string;
  fieldKey: string;
  /** Whose slot this code is. Carried so no screen has to infer it from a code. */
  role: "registered" | "partner" | "household";
  state: FieldState;
  amount: Agorot | null;
  candidateIds: string[];
};

/**
 * Builds the target values from approved candidates. Derived every time, never
 * stored, so a stale total cannot survive a change to the inputs (spec 3.1).
 *
 * A key whose aggregation is "single" with more than one value is a conflict,
 * not a sum. A key whose aggregation is "review" is never given a state of
 * approved, however many values it has.
 */
export function deriveTargetValues(
  maps: TargetMaps,
  name: TargetName,
  approved: readonly ApprovedValue[],
  options: { requiredFieldKeys?: readonly string[]; irrelevantFieldKeys?: readonly string[] } = {},
): DerivedTargetValue[] {
  const resolved = resolveTarget(maps, name);
  const required = new Set(options.requiredFieldKeys ?? []);
  const irrelevant = new Set(options.irrelevantFieldKeys ?? []);
  const out: DerivedTargetValue[] = [];

  for (const [key, slots] of Object.entries(resolved)) {
    const def = fieldDef(maps, key);
    const roles = ("household" in slots ? ["household"] : ["registered", "partner"]) as readonly (
      | "registered"
      | "partner"
      | "household"
    )[];

    for (const role of roles) {
      const code = "household" in slots ? slots.household : slots[role as "registered" | "partner"];
      const values = approved.filter((v) => v.fieldKey === key && v.role === role);

      if (irrelevant.has(key)) {
        out.push({ code, fieldKey: key, role, state: "irrelevant", amount: null, candidateIds: [] });
        continue;
      }
      if (values.length === 0) {
        out.push({
          code,
          fieldKey: key,
          role,
          state: required.has(key) ? "missing" : "pending",
          amount: null,
          candidateIds: [],
        });
        continue;
      }
      if (def.aggregation === "review") {
        out.push({
          code,
          fieldKey: key,
          role,
          state: "pending",
          amount: values.length === 1 ? values[0]!.amount : null,
          candidateIds: values.map((v) => v.candidateId),
        });
        continue;
      }
      if (def.aggregation === "single" && values.length > 1) {
        out.push({
          code,
          fieldKey: key,
          role,
          state: "conflict",
          amount: null,
          candidateIds: values.map((v) => v.candidateId),
        });
        continue;
      }
      const total = values.reduce((acc, v) => add(acc, v.amount), ZERO);
      out.push({
        code,
        fieldKey: key,
        role,
        state: "approved",
        amount: total,
        candidateIds: values.map((v) => v.candidateId),
      });
    }
  }
  return out;
}
