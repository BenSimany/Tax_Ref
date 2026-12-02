import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isBlocked, shekels, toExactString, ZERO, type Bps, type RuleResult } from "@tax/core-model";
import { loadYearPack } from "@tax/rules-data";
import { capitalGainsOnSecurities, securitiesLossAgainstInterest } from "@tax/rules-engine";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack = loadYearPack(2025, DATA_ROOT);

function must<T>(r: RuleResult<T>): T {
  if (isBlocked(r)) throw new Error(`blocked: ${r.reason} ${r.needs.join(",")}`);
  return r.value;
}

const at = (rate: number, gain: number) => ({ rateBps: rate as Bps, gain: shekels(gain) });
const run = (
  buckets: ReturnType<typeof at>[],
  current = 0,
  carried = 0,
  other = 0,
) =>
  capitalGainsOnSecurities(
    {
      buckets,
      currentYearLoss: shekels(current),
      carriedForwardLoss: shekels(carried),
      otherLosses: shekels(other),
    },
    pack,
  );

describe("form 1322, capital gain from traded securities", () => {
  it("charges the plain case at the rate the form prints", () => {
    // 25% on a real gain from securities is the common line.
    expect(toExactString(must(run([at(2500, 40000)])).tax)).toBe("10000.00");
    // 30% for a substantial shareholder, 15% for unindexed bonds.
    expect(toExactString(must(run([at(3000, 40000)])).tax)).toBe("12000.00");
    expect(toExactString(must(run([at(1500, 40000)])).tax)).toBe("6000.00");
  });

  it("takes the year's own loss off the gain before charging", () => {
    const r = must(run([at(2500, 40000)], 15000));
    expect(toExactString(r.tax)).toBe("6250.00");
    expect(r.unusedCurrentYearLoss).toBe(ZERO);
  });

  it("offsets the highest rate first, which is the taxpayer's choice to make", () => {
    // 20,000 of loss against gains of 10,000 at 30% and 30,000 at 15%. Taken
    // off the 30% first the tax is 15% of 20,000; the other way round it would
    // be 30% of 10,000, which is more.
    const r = must(run([at(3000, 10000), at(1500, 30000)], 20000));
    expect(toExactString(r.tax)).toBe("3000.00");
    expect(r.taxableByRate.map((b) => [b.rateBps, toExactString(b.taxable)])).toEqual([
      [1500, "20000.00"],
    ]);
  });

  it("applies the carried-forward loss after the current one", () => {
    const r = must(run([at(2500, 30000)], 10000, 25000));
    // 30,000 less 10,000 current, then 20,000 of the carried forward loss.
    expect(r.tax).toBe(ZERO);
    expect(toExactString(r.lossToCarryForward)).toBe("5000.00");
  });

  it("keeps what the year's loss could not use, for the interest table", () => {
    const r = must(run([at(2500, 4000)], 10000));
    expect(r.tax).toBe(ZERO);
    expect(toExactString(r.unusedCurrentYearLoss)).toBe("6000.00");
  });

  it("refuses a loss that is not from securities, which belongs on form 1301", () => {
    const r = run([at(2500, 40000)], 0, 0, 1);
    expect(isBlocked(r) && r.needs).toContain("capitalGains.otherLosses");
  });

  it("refuses a rate the form does not print for an individual", () => {
    const r = run([{ rateBps: 2400 as Bps, gain: shekels(40000) }]);
    expect(isBlocked(r) && r.needs).toContain("capitalGains.rate");
  });

  it("refuses a negative gain, which is a loss written in the wrong place", () => {
    const r = run([{ rateBps: 2500 as Bps, gain: shekels(-5000) }]);
    expect(isBlocked(r) && r.needs).toContain("capitalGains.gain");
  });
});

describe("the auxiliary table: a securities loss against interest and dividends", () => {
  const lines = [
    { key: "depositInterest25", amount: shekels(20000), rateBps: 2500 as Bps },
    { key: "interestSecurities15", amount: shekels(10000), rateBps: 1500 as Bps },
    { key: "dividend30", amount: shekels(50000), rateBps: 3000 as Bps },
  ];

  it("relieves the lines the form allows, highest rate first", () => {
    const r = must(securitiesLossAgainstInterest(shekels(25000), lines, pack));
    // The 30% dividend is above the 25% ceiling the form prints, so it is left
    // alone however much loss is going spare.
    expect(r.relieved.get("dividend30")).toBeUndefined();
    expect(toExactString(r.relieved.get("depositInterest25")!)).toBe("20000.00");
    expect(toExactString(r.relieved.get("interestSecurities15")!)).toBe("5000.00");
    expect(r.unusedLoss).toBe(ZERO);
  });

  it("gives back what it could not use", () => {
    const r = must(securitiesLossAgainstInterest(shekels(60000), lines, pack));
    expect(toExactString(r.unusedLoss)).toBe("30000.00");
  });

  it("does nothing when there is no loss left", () => {
    expect(must(securitiesLossAgainstInterest(ZERO, lines, pack)).relieved.size).toBe(0);
  });
});
