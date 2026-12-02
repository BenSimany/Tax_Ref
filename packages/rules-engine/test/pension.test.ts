import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isBlocked, shekels, toExactString, ZERO, type RuleResult } from "@tax/core-model";
import { loadYearPack } from "@tax/rules-data";
import { qualifyingPensionExemption, type PensionInput } from "@tax/rules-engine";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack = (year: number) => loadYearPack(year, DATA_ROOT);

function must<T>(result: RuleResult<T>): T {
  if (isBlocked(result)) throw new Error(`blocked: ${result.reason} ${result.needs.join(",")}`);
  return result.value;
}

/** A man born in 1955, so past retirement age in every year here. */
function retiree(over: Partial<PensionInput> = {}): PensionInput {
  return {
    taxYear: 2025,
    grossPension: shekels(120000),
    months: 12,
    sex: "male",
    birthYear: 1955,
    birthMonth: 3,
    earlyRetirementOnDisability: false,
    drewExemptSeveranceGrant: false,
    commutedPension: false,
    hasRecognisedPension: false,
    ...over,
  };
}

describe("section 9A, the qualifying pension exemption", () => {
  it("exempts the rate of the yearly ceiling, as the booklet's example does", () => {
    // "דע זכויותיך" 2025: a pension of 120,000 is exempt up to 57% of 113,160.
    const r = must(qualifyingPensionExemption(retiree(), pack(2025)));
    expect(toExactString(r.exempt)).toBe("64501.20");
    expect(toExactString(r.taxable)).toBe("55498.80");
  });

  it("counts the ceiling by months when the pension started mid-year", () => {
    // The booklet's other example: retired 1.6.2025, 60,000 over seven months.
    // The ceiling for those months is 66,010 and the exemption 57% of it.
    const r = must(qualifyingPensionExemption(retiree({ grossPension: shekels(60000), months: 7 }), pack(2025)));
    expect(toExactString(r.ceilingForMonths)).toBe("66010.00");
    expect(toExactString(r.exempt)).toBe("37625.70");
    expect(toExactString(r.taxable)).toBe("22374.30");
  });

  it("never exempts more than the pension itself", () => {
    const r = must(qualifyingPensionExemption(retiree({ grossPension: shekels(20000) }), pack(2025)));
    expect(toExactString(r.exempt)).toBe("20000.00");
    expect(r.taxable).toBe(ZERO);
  });

  it("uses the year's own rate, which rose from 52% to 57% in 2025", () => {
    // Born 1950, so past 67 in all of these years.
    const at = (year: number) =>
      toExactString(
        must(qualifyingPensionExemption(retiree({ taxYear: year, birthYear: 1950 }), pack(year))).exempt,
      );
    expect(at(2024)).toBe("58843.20");
    expect(at(2023)).toBe("56908.80");
    expect(at(2021)).toBe("52790.40");
  });

  it("gives nothing before retirement age, without pretending it is blocked", () => {
    const r = must(qualifyingPensionExemption(retiree({ birthYear: 1975 }), pack(2025)));
    expect(r.exempt).toBe(ZERO);
    expect(toExactString(r.taxable)).toBe("120000.00");
  });

  it("uses the women's table, which rises with the year of birth", () => {
    // Born 1962, retirement age 63, so reached in 2025.
    const atAge = (birthYear: number) =>
      must(qualifyingPensionExemption(retiree({ sex: "female", birthYear }), pack(2025))).exempt;
    expect(atAge(1962)).not.toBe(ZERO);
    // Born 1970, retirement age 65, not reached until 2035.
    expect(atAge(1970)).toBe(ZERO);
  });

  it("still exempts someone who retired early on a stable disability", () => {
    const r = must(
      qualifyingPensionExemption(
        retiree({ birthYear: 1975, earlyRetirementOnDisability: true }),
        pack(2025),
      ),
    );
    expect(toExactString(r.exempt)).toBe("64501.20");
  });

  it("refuses the three cases that need a history the form does not hold", () => {
    for (const key of ["drewExemptSeveranceGrant", "commutedPension", "hasRecognisedPension"] as const) {
      const r = qualifyingPensionExemption(retiree({ [key]: true }), pack(2025));
      expect(isBlocked(r), key).toBe(true);
      const unknown = qualifyingPensionExemption(retiree({ [key]: null }), pack(2025));
      expect(isBlocked(unknown), `${key} unknown`).toBe(true);
    }
  });

  it("refuses a month count that is not a month count", () => {
    for (const months of [0, 13, 6.5]) {
      expect(isBlocked(qualifyingPensionExemption(retiree({ months }), pack(2025))), String(months)).toBe(true);
    }
  });
});
