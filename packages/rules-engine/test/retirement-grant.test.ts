import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isBlocked, shekels, toExactString, ZERO, type RuleResult } from "@tax/core-model";
import { loadYearPack } from "@tax/rules-data";
import {
  deathGrantGuidance,
  retirementGrantExemption,
  type RetirementGrantInput,
} from "@tax/rules-engine";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack = (year: number) => loadYearPack(year, DATA_ROOT);

function must<T>(r: RuleResult<T>): T {
  if (isBlocked(r)) throw new Error(`blocked: ${r.reason} ${r.needs.join(",")}`);
  return r.value;
}

const grant = (over: Partial<RetirementGrantInput> = {}): RetirementGrantInput => ({
  grant: shekels(300000),
  lastMonthlySalary: shekels(12000),
  yearsOfWork: 20,
  paidOnDeath: false,
  spreadingRequested: false,
  ...over,
});

describe("section 9(7a), the grant paid on leaving work", () => {
  it("exempts 150% of the last salary for each year of work", () => {
    // 150% of 12,000 is 18,000, above the 13,750 the year allows, so the
    // ceiling binds: 13,750 x 20 years.
    const r = must(retirementGrantExemption(grant(), pack(2025)));
    expect(toExactString(r.exemptPerYearOfWork)).toBe("13750.00");
    expect(toExactString(r.exempt)).toBe("275000.00");
    expect(toExactString(r.taxable)).toBe("25000.00");
  });

  it("uses the salary itself when 150% of it is under the ceiling", () => {
    // 150% of 8,000 is 12,000, which is below 13,750.
    const r = must(retirementGrantExemption(grant({ lastMonthlySalary: shekels(8000) }), pack(2025)));
    expect(toExactString(r.exemptPerYearOfWork)).toBe("12000.00");
    expect(toExactString(r.exempt)).toBe("240000.00");
  });

  it("never exempts more than the grant", () => {
    const r = must(retirementGrantExemption(grant({ grant: shekels(50000) }), pack(2025)));
    expect(toExactString(r.exempt)).toBe("50000.00");
    expect(r.taxable).toBe(ZERO);
  });

  it("counts a part year in proportion", () => {
    const r = must(retirementGrantExemption(grant({ yearsOfWork: 20.5 }), pack(2025)));
    expect(toExactString(r.exempt)).toBe("281875.00");
  });

  it("uses the year's own ceiling", () => {
    // 12,340 in 2021 against 13,750 in 2025, on the same facts.
    const r = must(retirementGrantExemption({ ...grant() }, pack(2021)));
    expect(toExactString(r.exemptPerYearOfWork)).toBe("12340.00");
  });

  it("refuses a grant paid on death, which form 135 has no route for", () => {
    const r = retirementGrantExemption(grant({ paidOnDeath: true }), pack(2025));
    expect(isBlocked(r) && r.needs).toContain("deathGrant");
    // The refusal has to say WHY, because the user cannot act on "no".
    expect(isBlocked(r) && r.note).toContain("1301");
  });

  it("refuses when spreading was asked for, which takes the case off form 135", () => {
    const r = retirementGrantExemption(grant({ spreadingRequested: true }), pack(2025));
    expect(isBlocked(r) && r.needs).toContain("severanceSpread8c");
  });

  it("refuses when it is not known whether spreading was asked for", () => {
    const r = retirementGrantExemption(grant({ spreadingRequested: null }), pack(2025));
    expect(isBlocked(r) && r.needs).toContain("retirementGrant.spreading");
  });

  it("refuses without the years of work or the last salary", () => {
    expect(isBlocked(retirementGrantExemption(grant({ yearsOfWork: 0 }), pack(2025)))).toBe(true);
    expect(isBlocked(retirementGrantExemption(grant({ lastMonthlySalary: ZERO }), pack(2025)))).toBe(true);
  });

  it("does nothing when there was no grant", () => {
    expect(must(retirementGrantExemption(grant({ grant: ZERO }), pack(2025))).exempt).toBe(ZERO);
  });
});

describe("section 9(7a)(b), the grant paid on death", () => {
  const death = (over: Partial<RetirementGrantInput> = {}) =>
    grant({ paidOnDeath: true, ...over });

  it("exempts two months of salary for each year of work", () => {
    // Two months of 12,000 is 24,000, below the 27,520 the year allows, so the
    // salary binds rather than the ceiling: 24,000 x 20 years = 480,000, which
    // is more than the grant, so all of it is exempt.
    const r = must(deathGrantGuidance(death(), pack(2025)));
    expect(toExactString(r.exemptPerYearOfWork)).toBe("24000.00");
    expect(toExactString(r.exempt)).toBe("300000.00");
    expect(toExactString(r.taxable)).toBe("0.00");
  });

  it("is capped by the year's own ceiling when the salary is high", () => {
    // Two months of 20,000 is 40,000, above the 27,520 ceiling, so 27,520
    // binds. 27,520 x 5 = 137,600 exempt out of 300,000.
    const r = must(
      deathGrantGuidance(death({ lastMonthlySalary: shekels(20000), yearsOfWork: 5 }), pack(2025)),
    );
    expect(toExactString(r.exemptPerYearOfWork)).toBe("27520.00");
    expect(toExactString(r.exempt)).toBe("137600.00");
    expect(toExactString(r.taxable)).toBe("162400.00");
  });

  it("takes its ceiling from the booklet and never doubles the retirement one", () => {
    // The two ceilings are published separately and each is rounded on its
    // own, so "twice the retirement grant" is WRONG as an implementation even
    // though it is right as a description. In 2021 the booklet prints 12,340
    // and 24,700, and twice 12,340 is 24,680. Four of the six years differ
    // this way, which is why nothing here derives one ceiling from the other.
    const offBy: Record<number, number> = {};
    for (const year of [2020, 2021, 2022, 2023, 2024, 2025]) {
      const p = pack(year);
      const retirement = p.ceilings.retirementGrantExemptionPerYear9_7aA;
      const onDeath = p.ceilings.deathGrantExemptionPerYear9_7aB;
      // Close to double, always: within one hundred shekels.
      expect(Math.abs(onDeath - retirement * 2), String(year)).toBeLessThanOrEqual(10000);
      if (onDeath !== retirement * 2) offBy[year] = onDeath - retirement * 2;
    }
    expect(offBy).toEqual({ 2021: 2000, 2022: 1000, 2024: 2000, 2025: 2000 });
  });

  it("names form 1301, the 40% cap of section 125A, and the other routes", () => {
    const r = must(
      deathGrantGuidance(death({ lastMonthlySalary: shekels(20000), yearsOfWork: 5 }), pack(2025)),
    );
    expect(r.requiredForm).toBe("1301");
    expect(r.maxRateBps).toBe(4000);
    // Spreading back, and electing to be taxed as the deceased's income.
    expect(r.alternativeRoutes.length).toBeGreaterThanOrEqual(2);
  });

  it("says in the trace why this is not on form 135, and that surtax may apply", () => {
    const r = deathGrantGuidance(
      death({ lastMonthlySalary: shekels(20000), yearsOfWork: 5 }),
      pack(2025),
    );
    if (isBlocked(r)) throw new Error("expected guidance");
    const detail = r.trace.map((t) => t.detail).join(" ");
    expect(detail).toContain("258/272");
    expect(detail).toContain("מס יסף");
  });

  it("refuses to be used for a retirement grant", () => {
    const r = deathGrantGuidance(grant({ paidOnDeath: false }), pack(2025));
    expect(isBlocked(r) && r.needs).toContain("deathGrant.paidOnDeath");
  });

  it("needs the salary and the years of work, like the retirement grant does", () => {
    expect(isBlocked(deathGrantGuidance(death({ yearsOfWork: 0 }), pack(2025)))).toBe(true);
    expect(isBlocked(deathGrantGuidance(death({ lastMonthlySalary: ZERO }), pack(2025)))).toBe(true);
    expect(isBlocked(deathGrantGuidance(death({ grant: ZERO }), pack(2025)))).toBe(true);
  });
});
