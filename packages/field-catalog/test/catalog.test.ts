import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { agorot, shekels, toExactString } from "@tax/core-model";
import {
  assertCatalogInvariants,
  blockingFieldKeys,
  CatalogError,
  codeFor,
  codesInFormOrder,
  deriveTargetValues,
  fieldDef,
  fieldFor,
  loadFieldCatalog,
  loadTargetMaps,
  mappingVersionOf,
  parseCatalog,
  parseTargetMaps,
  partnerCodeOf,
  resolveTarget,
  TargetError,
  type ApprovedValue,
} from "@tax/field-catalog";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const catalog = loadFieldCatalog(2025, DATA_ROOT);
const maps = loadTargetMaps(2025, DATA_ROOT);

describe("the shipped catalog of form 135", () => {
  it("carries the whole form", () => {
    // 111 codes read off the official accessible PDF (spec 6).
    expect(Object.keys(catalog.codes)).toHaveLength(111);
    expect(catalog.status).toBe("verified");
  });

  it("records that the official PDF is not fillable", () => {
    expect(catalog.fillable).toBe(false);
    expect(catalog.fillableNote).toContain("AcroForm");
  });

  it("passes its own invariants", () => {
    expect(() => assertCatalogInvariants(catalog)).not.toThrow();
  });

  it("holds the two social-insurance fields the earlier specs missed", () => {
    // 250/270 received directly, 194/196 received as an employee and not in form 106.
    expect(fieldFor(catalog, "250").label).toContain("שלא התקבלו כשכיר");
    expect(fieldFor(catalog, "194").label).toContain("כשכיר");
    expect(partnerCodeOf(catalog, "250")).toBe("270");
    expect(partnerCodeOf(catalog, "194")).toBe("196");
  });

  it("records that salary includes social insurance received as an employee", () => {
    expect(fieldFor(catalog, "158").note).toContain("תקבולי ביטוח לאומי שהתקבלו כשכיר");
    // And that the form 106 section number is the same as the field code, which
    // is what makes code-anchored extraction possible (spec 5.1).
    expect(fieldFor(catalog, "158").note).toContain("זהה למספר השדה");
  });

  it("treats 042, 043 and 040 as household totals", () => {
    for (const code of ["042", "043", "040"]) {
      expect(fieldFor(catalog, code).role).toBe("household");
      expect(partnerCodeOf(catalog, code)).toBeNull();
    }
  });

  it("holds field 135, whose code collides with the form number", () => {
    expect(fieldFor(catalog, "135").label).toContain("עמית עצמאי");
    expect(partnerCodeOf(catalog, "135")).toBe("180");
  });

  it("records that 043 covers only the deposit interest fields", () => {
    const note = fieldFor(catalog, "043").note;
    expect(note).toContain("078");
    expect(note).toContain("126");
    expect(note).toContain("142");
  });

  it("records that the disabled-child point and the institution credit are alternatives", () => {
    expect(fieldFor(catalog, "023").note).toContain("132/232");
    expect(fieldFor(catalog, "132").note).toContain("023/131");
  });

  it("lists the disqualifiers from the form header", () => {
    const keys = catalog.disqualifiers.map((d) => d.key);
    expect(keys).toContain("businessIncome");
    expect(keys).toContain("foreignIncome");
    expect(keys).toContain("nonTradedCapitalGain");
    expect(keys).toContain("severanceSpread8c");
    expect(keys).toContain("excessEmployerContributions");
  });

  it("orders codes the way the printed form reads", () => {
    const order = codesInFormOrder(catalog);
    expect(order.indexOf("158")).toBeLessThan(order.indexOf("172"));
    expect(order.indexOf("277")).toBeLessThan(order.indexOf("158"));
    expect(order.indexOf("158")).toBeLessThan(order.indexOf("042"));
  });

  it("refuses a code that is not in the catalog", () => {
    expect(() => fieldFor(catalog, "999")).toThrow(CatalogError);
  });
});

describe("every shipped year's catalog", () => {
  const YEARS = [2020, 2021, 2022, 2023, 2024, 2025] as const;

  for (const year of YEARS) {
    it(`${year} passes its own invariants and its target map's`, () => {
      const c = loadFieldCatalog(year, DATA_ROOT);
      const m = loadTargetMaps(year, DATA_ROOT);
      expect(c.taxYear).toBe(year);
      expect(c.status).toBe("verified");
      expect(() => assertCatalogInvariants(c)).not.toThrow();
      // Every code a target map names must be a code of that year's own form.
      for (const value of deriveTargetValues(m, "form135", [])) {
        expect(() => fieldFor(c, value.code), `${year} ${value.code}`).not.toThrow();
      }
    });
  }

  it("holds 112 codes in 2024 and 110 in 2021 to 2023", () => {
    // 2024 is 2025 plus field 059; 2021 to 2023 are 2024 without 011/012.
    expect(Object.keys(loadFieldCatalog(2024, DATA_ROOT).codes)).toHaveLength(112);
    for (const year of [2021, 2022, 2023] as const) {
      expect(Object.keys(loadFieldCatalog(year, DATA_ROOT).codes), String(year)).toHaveLength(110);
    }
  });

  it("gives each year its own mapping version", () => {
    const versions = YEARS.map((y) =>
      mappingVersionOf(loadFieldCatalog(y, DATA_ROOT), loadTargetMaps(y, DATA_ROOT)),
    );
    expect(new Set(versions).size).toBe(YEARS.length);
    for (const [index, year] of YEARS.entries()) {
      expect(versions[index]).toContain(String(year));
    }
  });

  it("maps field 059 only in the years whose form has it", () => {
    expect(codeFor(loadTargetMaps(2024, DATA_ROOT), "form135", "housePropertyIncome", "household")).toBe("059");
    // 2025 has no such field key at all, so asking for its definition throws.
    expect(() => fieldDef(loadTargetMaps(2025, DATA_ROOT), "housePropertyIncome")).toThrow(TargetError);
  });

  it("puts 059 where the printed form puts it, just before 167", () => {
    // The copy-out sheet is read while looking at the paper form, so its order
    // inside a section has to be that year's printed order.
    const order = codesInFormOrder(loadFieldCatalog(2024, DATA_ROOT));
    expect(order.indexOf("059")).toBeLessThan(order.indexOf("167"));
    expect(order.indexOf("213")).toBeLessThan(order.indexOf("059"));
  });

  it("keeps house-property income out of the estimate", () => {
    // Rental that is not residential is income not from personal exertion, which
    // the verified salary route does not cover.
    expect(blockingFieldKeys(loadTargetMaps(2024, DATA_ROOT))).toContain("housePropertyIncome");
  });
});

describe("catalog invariants", () => {
  const base = () => JSON.parse(readFileSync(join(DATA_ROOT, "2025", "fields.json"), "utf8")) as any;

  it("rejects an asymmetric pair", () => {
    const bad = base();
    bad.codes["172"].pairCode = "999";
    expect(() => parseCatalog(bad)).toThrow(CatalogError);
  });

  it("rejects a pair that shares a role", () => {
    const bad = base();
    bad.codes["172"].role = "registered";
    expect(() => parseCatalog(bad)).toThrow(CatalogError);
  });

  it("rejects a field with no pair that is not a household field", () => {
    const bad = base();
    bad.codes["042"].role = "registered";
    expect(() => parseCatalog(bad)).toThrow(CatalogError);
  });
});

describe("target maps", () => {
  it("maps every field key to a code that exists", () => {
    expect(Object.keys(maps.fields).length).toBeGreaterThan(20);
    expect(codeFor(maps, "form135", "salary", "registered")).toBe("158");
    expect(codeFor(maps, "form135", "salary", "partner")).toBe("172");
    expect(codeFor(maps, "form135", "withheldSalaryTax", "household")).toBe("042");
    expect(codeFor(maps, "form135", "withheldSalaryTax", "registered")).toBeNull();
  });

  it("inherits the simulator map rather than duplicating it", () => {
    const printed = resolveTarget(maps, "form135");
    const simulator = resolveTarget(maps, "simulator");
    expect(Object.keys(simulator).length).toBeLessThan(Object.keys(printed).length);
    // The keys the simulator keeps point at the same codes as the printed form.
    for (const key of Object.keys(simulator)) {
      expect(simulator[key]).toEqual(printed[key]);
    }
    // Both social-insurance routes survive into the simulator, as separate codes.
    expect(codeFor(maps, "simulator", "socialInsuranceAsEmployeeNotIn106", "registered")).toBe("194");
    expect(codeFor(maps, "simulator", "socialInsuranceDirect", "registered")).toBe("250");
  });

  it("rejects two field keys producing the same code", () => {
    const bad = JSON.parse(readFileSync(join(DATA_ROOT, "2025", "targets.json"), "utf8")) as any;
    bad.targets.form135.donations = { registered: "158", partner: "172" };
    expect(() => parseTargetMaps(bad)).toThrow(TargetError);
  });

  it("rejects a scope that disagrees with the code slots", () => {
    const bad = JSON.parse(readFileSync(join(DATA_ROOT, "2025", "targets.json"), "utf8")) as any;
    bad.fields.salary.scope = "household";
    expect(() => parseTargetMaps(bad)).toThrow(TargetError);
  });

  it("names the field keys whose presence blocks the estimate", () => {
    const blocking = blockingFieldKeys(maps);
    expect(blocking).toContain("taxableRetirement");
    // Form 1322 is modelled now, so the securities fields compute too.
    expect(blocking).not.toContain("capitalSalesTurnover");
    // Section 45A was pinned against the official simulator, so the three
    // payments it covers now compute instead of blocking.
    expect(blocking).not.toContain("lifeInsuranceRisk");
    expect(blocking).not.toContain("survivorsPension");
    expect(blocking).not.toContain("employeePensionCredit");
    expect(blocking).not.toContain("salary");
  });

  it("carries a mapping version that identifies the pair of files", () => {
    expect(mappingVersionOf(catalog, maps)).toBe("135.2025.c1t1.2026-11-13");
  });
});

describe("deriving target values from approved candidates", () => {
  const value = (fieldKey: string, role: ApprovedValue["role"], shek: number, id: string): ApprovedValue => ({
    fieldKey,
    role,
    amount: shekels(shek),
    candidateId: id,
  });

  function find(values: ReturnType<typeof deriveTargetValues>, code: string) {
    const hit = values.find((v) => v.code === code);
    if (!hit) throw new Error(`no derived value for code ${code}`);
    return hit;
  }

  it("sums several employers into one code", () => {
    const derived = deriveTargetValues(maps, "form135", [
      value("salary", "registered", 70000, "c1"),
      value("salary", "registered", 50000, "c2"),
      value("withheldSalaryTax", "household", 9000, "c3"),
    ]);
    const salary = find(derived, "158");
    expect(salary.state).toBe("approved");
    expect(toExactString(salary.amount!)).toBe("120000.00");
    expect(salary.candidateIds).toEqual(["c1", "c2"]);
    expect(toExactString(find(derived, "042").amount!)).toBe("9000.00");
  });

  it("keeps the two social-insurance routes in separate codes", () => {
    const derived = deriveTargetValues(maps, "form135", [
      value("salary", "registered", 110000, "c1"),
      value("socialInsuranceAsEmployeeNotIn106", "registered", 10000, "c2"),
    ]);
    expect(toExactString(find(derived, "158").amount!)).toBe("110000.00");
    expect(toExactString(find(derived, "194").amount!)).toBe("10000.00");
    // Nothing landed in the direct-receipt code.
    expect(find(derived, "250").state).toBe("pending");
  });

  it("treats an approved zero as a value, not as missing", () => {
    const derived = deriveTargetValues(
      maps,
      "form135",
      [{ fieldKey: "salary", role: "registered", amount: agorot(0), candidateId: "c0" }],
      { requiredFieldKeys: ["salary"] },
    );
    const salary = find(derived, "158");
    expect(salary.state).toBe("approved");
    expect(toExactString(salary.amount!)).toBe("0.00");
  });

  it("reports a required field with no value as missing, and others as pending", () => {
    const derived = deriveTargetValues(maps, "form135", [], { requiredFieldKeys: ["salary"] });
    expect(find(derived, "158").state).toBe("missing");
    expect(find(derived, "037").state).toBe("pending");
  });

  it("reports a conflict when a single-value field gets two values", () => {
    const derived = deriveTargetValues(maps, "form135", [
      value("capitalLossCarryForward", "household", 100, "c1"),
      value("capitalLossCarryForward", "household", 200, "c2"),
    ]);
    const conflict = find(derived, "166");
    expect(conflict.state).toBe("conflict");
    expect(conflict.amount).toBeNull();
    expect(conflict.candidateIds).toEqual(["c1", "c2"]);
  });

  it("never approves a review-only field", () => {
    const derived = deriveTargetValues(maps, "form135", [
      value("capitalSalesTurnover", "household", 50000, "c1"),
    ]);
    expect(find(derived, "256").state).toBe("pending");
  });

  it("marks a field that an answer took out of scope as irrelevant", () => {
    const derived = deriveTargetValues(maps, "form135", [value("donations", "registered", 1000, "c1")], {
      irrelevantFieldKeys: ["donations"],
    });
    const donation = find(derived, "037");
    expect(donation.state).toBe("irrelevant");
    expect(donation.amount).toBeNull();
    expect(donation.candidateIds).toEqual([]);
  });

  it("keeps each spouse in their own code", () => {
    const derived = deriveTargetValues(maps, "form135", [
      value("salary", "registered", 70000, "c1"),
      value("salary", "partner", 50000, "c2"),
    ]);
    expect(toExactString(find(derived, "158").amount!)).toBe("70000.00");
    expect(toExactString(find(derived, "172").amount!)).toBe("50000.00");
  });

  it("carries the role on every derived value, so no screen infers it", () => {
    const derived = deriveTargetValues(maps, "form135", []);
    const salary = find(derived, "158");
    const partner = find(derived, "172");
    const household = find(derived, "042");
    expect(salary.role).toBe("registered");
    expect(partner.role).toBe("partner");
    expect(household.role).toBe("household");
    // And it always agrees with the catalog.
    for (const value of derived) {
      expect(value.role, value.code).toBe(fieldFor(catalog, value.code).role);
    }
  });

  it("gives every derived value a code that is in the catalog", () => {
    const derived = deriveTargetValues(maps, "form135", []);
    for (const v of derived) {
      expect(() => fieldFor(catalog, v.code), v.code).not.toThrow();
      expect(() => fieldDef(maps, v.fieldKey), v.fieldKey).not.toThrow();
    }
  });
});
