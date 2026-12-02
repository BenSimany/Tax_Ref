import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isBlocked, shekels, toExactString, ZERO, type Bps, type RuleResult } from "@tax/core-model";
import { loadYearPack } from "@tax/rules-data";
import { fixedRateTax, type FixedRateAmount } from "@tax/rules-engine";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack = (year: number) => loadYearPack(year, DATA_ROOT);

function must<T>(result: RuleResult<T>): T {
  if (isBlocked(result)) throw new Error(`blocked: ${result.reason} ${result.needs.join(",")}`);
  return result.value;
}

const line = (
  fieldKey: string,
  amount: number,
  rate: number,
  depositInterest = false,
): FixedRateAmount => ({
  fieldKey,
  label: fieldKey,
  amount: shekels(amount),
  rateBps: rate as Bps,
  depositInterest,
});

describe("income taxed at its own flat rate", () => {
  it("charges each line at the rate printed beside it on the form", () => {
    // Each of these was confirmed on the official simulator by adding 50,000
    // to that field and watching the gross tax rise by exactly that share.
    const r = must(
      fixedRateTax(
        [
          line("dividendRedeemableShares25", 50000, 2500),
          line("interestSecurities35", 50000, 3500),
          line("residentialRent10", 50000, 1000),
        ],
        shekels(400000),
        1980,
        pack(2025),
      ),
    );
    expect(toExactString(r.tax)).toBe("35000.00");
  });

  it("gives nothing to charge when there is no such income", () => {
    expect(must(fixedRateTax([], shekels(120000), 1980, pack(2025))).tax).toBe(ZERO);
  });
});

describe("section 125D relief on deposit interest", () => {
  // Salary 20,000 and deposit interest at 25%, which is how the simulator was
  // driven. For 2025 the favoured ceiling is 69,840 and the deduction 10,920.
  const relief = (salary: number, interest: number, birthYear = 1980, married = false) =>
    fixedRateTax([line("depositInterest25", interest, 2500, true)], {
      otherIncome: shekels(salary),
      birthYear,
      married,
    }, pack(2025));

  it("gives the whole deduction while the total income is under the ceiling", () => {
    expect(toExactString(must(relief(20000, 40000)).interestRelief)).toBe("10920.00");
  });

  it("gives back a shekel of relief for every shekel over the ceiling", () => {
    // 20,000 plus 50,000 is 160 over 69,840, so the deduction loses 160.
    expect(toExactString(must(relief(20000, 50000)).interestRelief)).toBe("10760.00");
    expect(toExactString(must(relief(20000, 60000)).interestRelief)).toBe("760.00");
  });

  it("runs out entirely once the income is far enough over", () => {
    expect(must(relief(60000, 50000)).interestRelief).toBe(ZERO);
  });

  it("never exceeds the interest itself", () => {
    expect(toExactString(must(relief(20000, 5000)).interestRelief)).toBe("5000.00");
  });

  it("takes the relief off the interest before charging it", () => {
    // 50,000 of interest at 25% with 10,760 taken out of charge.
    expect(toExactString(must(relief(20000, 50000)).tax)).toBe("9810.00");
  });

  it("adds the age pieces for anyone born in 1948 or earlier", () => {
    // Born 1948 is in and born 1949 is out: section 125D(c) wants someone who
    // was 55 on 1.1.2003, and the simulator reads that off the birth year.
    expect(toExactString(must(relief(20000, 50000, 1948)).interestRelief)).toBe("43260.00");
    expect(toExactString(must(relief(20000, 50000, 1949)).interestRelief)).toBe("10760.00");
  });

  it("follows the age branch through every case the simulator was asked", () => {
    // Three pieces: the low-income deduction, the age deduction of 125D(c),
    // and 35% of whatever the other income leaves unused of the qualifying
    // pension ceiling of 113,160. The third is why the relief shrinks as the
    // salary grows even when the interest does not move.
    const age = (salary: number, interest: number, married = false) =>
      toExactString(must(relief(salary, interest, 1940, married)).interestRelief);
    expect(age(10000, 50000)).toBe("43420.00");
    expect(age(20000, 50000)).toBe("43260.00");
    expect(age(40000, 50000)).toBe("32500.00");
    expect(age(70000, 50000)).toBe("30106.00");
    expect(age(100000, 50000)).toBe("19606.00");
    expect(age(120000, 50000)).toBe("15000.00");
    expect(age(20000, 60000)).toBe("36760.00");
    expect(age(20000, 80000)).toBe("43000.00");
    expect(age(20000, 100000)).toBe("47606.00");
    expect(age(20000, 150000)).toBe("47606.00");
    // Never more than the interest itself.
    expect(age(20000, 10000)).toBe("10000.00");
    // A couple gets the larger age deduction of 125D(c)(2).
    expect(age(20000, 50000, true)).toBe("46620.00");
  });

  it("leaves interest that is not from a deposit alone", () => {
    const r = must(
      fixedRateTax([line("interestSecurities25", 50000, 2500)], shekels(20000), 1980, pack(2025)),
    );
    expect(r.interestRelief).toBe(ZERO);
    expect(toExactString(r.tax)).toBe("12500.00");
  });
});
