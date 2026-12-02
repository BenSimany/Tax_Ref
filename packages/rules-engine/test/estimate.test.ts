import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  agorot,
  isBlocked,
  isComputed,
  shekels,
  toDisplayShekels,
  sub,
  toExactString,
  ZERO,
  type RuleResult,
} from "@tax/core-model";
import { loadYearPack, type YearPack } from "@tax/rules-data";
import {
  computeEstimate,
  emptyEstimateInput,
  emptyPersonEstimateInput,
  grossTax,
  marginalBps,
} from "@tax/rules-engine";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack2025 = loadYearPack(2025, DATA_ROOT);

function mustCompute<T>(r: RuleResult<T>): T {
  if (isBlocked(r)) throw new Error(`expected a computed result, got blocked: ${r.reason} ${r.needs.join(",")}`);
  return r.value;
}

/** The salary-only case the master spec calls scenario 1 (spec 7.5). */
function scenarioOne(pack: YearPack = pack2025) {
  return withPerson(pack, {
    // Employer A 70,000 + employer B 50,000, both mapped to code 158.
    personalExertionIncome: shekels(120000),
  }, {
    // 5,000 + 4,000 withheld, mapped to code 042.
    taxWithheld: shekels(9000),
  });
}

/** One resident man, with whatever else the case needs on top. */
function withPerson(
  pack: YearPack,
  person: Partial<ReturnType<typeof emptyPersonEstimateInput>>,
  household: Partial<ReturnType<typeof emptyEstimateInput>> = {},
) {
  const input = emptyEstimateInput(pack.taxYear);
  const base = emptyPersonEstimateInput(pack.taxYear);
  return {
    ...input,
    ...household,
    people: [
      {
        ...base,
        ...person,
        creditPoints: {
          ...base.creditPoints,
          resident: true,
          sex: "male" as const,
          ...(person.creditPoints ?? {}),
        },
      },
    ],
  };
}

describe("reference scenario 1, verified against the official simulator", () => {
  it("reproduces the simulator to the agora", () => {
    const e = mustCompute(computeEstimate(scenarioOne(), pack2025));

    // 84,120 x 10% = 8,412 and 35,880 x 14% = 5,023.20
    expect(toExactString(e.grossTax)).toBe("13435.20");
    // 2.25 points x 2,904
    expect(toExactString(e.creditPointsValue)).toBe("6534.00");
    expect(toExactString(e.taxAfterCredits)).toBe("6901.20");
    expect(toExactString(e.balance)).toBe("2098.80");
    expect(e.direction).toBe("refund");
  });

  it("matches the whole shekels the simulator displayed", () => {
    const e = mustCompute(computeEstimate(scenarioOne(), pack2025));
    expect(toDisplayShekels(e.grossTax)).toBe(13435);
    expect(toDisplayShekels(e.taxAfterCredits)).toBe(6901);
    expect(toDisplayShekels(e.balance)).toBe(2099);
    // None of these land on the half shekel, which is the case we have not verified.
    expect(e.displayRoundingUnverified).toBe(false);
  });

  it("gives a woman the extra half point", () => {
    const e = mustCompute(
      computeEstimate(
        withPerson(
          pack2025,
          { personalExertionIncome: shekels(120000), creditPoints: { sex: "female" } as never },
          { taxWithheld: shekels(9000) },
        ),
        pack2025,
      ),
    );
    // 2.75 x 2,904 = 7,986
    expect(toExactString(e.creditPointsValue)).toBe("7986.00");
    expect(toExactString(e.taxAfterCredits)).toBe("5449.20");
  });

  it("explains itself line by line", () => {
    const r = computeEstimate(scenarioOne(), pack2025);
    if (!isComputed(r)) throw new Error("expected computed");
    const keys = r.trace.map((t) => t.key);
    expect(keys).toContain("income.taxable.registered");
    expect(keys).toContain("bracket.0");
    expect(keys).toContain("bracket.1");
    expect(keys).toContain("tax.gross.registered");
    expect(keys).toContain("credit.points.registered");
    expect(keys).toContain("tax.afterCredits");
    expect(keys).toContain("balance");
    expect(r.trace.find((t) => t.key === "bracket.0")?.detail).toBe("84120.00 × 10%");
  });
});

describe("reference scenario 2: a direct social-insurance receipt must not be double counted", () => {
  it("gives the same result as scenario 1 when the receipt is mapped once", () => {
    const base = scenarioOne();
    // 110,000 in code 158 plus 10,000 in code 194: the same 120,000 of income.
    const split = mustCompute(
      computeEstimate({ ...base, personalExertionIncome: shekels(110000 + 10000) }, pack2025),
    );
    const single = mustCompute(computeEstimate(base, pack2025));
    expect(toExactString(split.balance)).toBe(toExactString(single.balance));
    expect(toExactString(split.balance)).toBe("2098.80");
  });
});

describe("bracket edges", () => {
  it("charges nothing on no income", () => {
    expect(toExactString(mustCompute(grossTax(ZERO, "personalExertion", pack2025)))).toBe("0.00");
  });

  it("is exact at the first bracket top and one agora past it", () => {
    expect(toExactString(mustCompute(grossTax(shekels(84120), "personalExertion", pack2025)))).toBe("8412.00");
    const past = mustCompute(grossTax(agorot(8412000 + 1), "personalExertion", pack2025));
    // One extra agora at 14% truncates to nothing, so the tax is unchanged.
    expect(toExactString(past)).toBe("8412.00");
    // One extra shekel at 14% is 14 agorot.
    expect(toExactString(mustCompute(grossTax(shekels(84121), "personalExertion", pack2025)))).toBe("8412.14");
  });

  it("reports the marginal rate", () => {
    expect(marginalBps(shekels(84120), "personalExertion", pack2025)).toBe(1000);
    expect(marginalBps(shekels(84121), "personalExertion", pack2025)).toBe(1400);
    expect(marginalBps(shekels(600000), "personalExertion", pack2025)).toBe(4700);
  });

  it("starts income that is not from personal exertion at 31%", () => {
    expect(toExactString(mustCompute(grossTax(shekels(1000), "nonPersonalExertion", pack2025)))).toBe("310.00");
  });

  it("refuses a negative taxable income rather than guessing", () => {
    const r = grossTax(agorot(-1), "personalExertion", pack2025);
    expect(isBlocked(r) && r.reason).toBe("ambiguousInput");
  });
});

describe("a positive balance is shown as a payment, not hidden", () => {
  it("reports direction payment when too little was withheld", () => {
    const base = scenarioOne();
    const e = mustCompute(computeEstimate({ ...base, taxWithheld: shekels(1000) }, pack2025));
    expect(e.direction).toBe("payment");
    expect(toExactString(e.balance)).toBe("-5901.20");
  });

  it("reports nil when the withholding matches exactly", () => {
    const base = scenarioOne();
    const e = mustCompute(computeEstimate({ ...base, taxWithheld: agorot(690120) }, pack2025));
    expect(e.direction).toBe("nil");
    expect(toExactString(e.balance)).toBe("0.00");
  });

  it("never produces negative tax after credits", () => {
    const e = mustCompute(
      computeEstimate(
        withPerson(pack2025, { personalExertionIncome: shekels(20000) }, { taxWithheld: shekels(9000) }),
        pack2025,
      ),
    );
    expect(toExactString(e.taxAfterCredits)).toBe("0.00");
    // The whole withholding comes back, and not more.
    expect(toExactString(e.balance)).toBe("9000.00");
  });
});

describe("the blocking discipline", () => {
  it("charges income that is not from personal exertion on its own ladder, above the salary", () => {
    // Confirmed on the official simulator: 50,000 of such income cost 31% on
    // top of a 120,000 salary and 35% on top of a 250,000 one, because section
    // 121(b) stacks it rather than charging it from the first shekel.
    const at = (salary: number, other: number) => {
      const r = computeEstimate(
        withPerson(
          pack2025,
          { personalExertionIncome: shekels(salary) },
          { nonPersonalExertionIncome: shekels(other), taxWithheld: shekels(9000) },
        ),
        pack2025,
      );
      if (isBlocked(r)) throw new Error(`blocked: ${r.needs.join(",")}`);
      return r.value.grossTax;
    };
    const salaryOnly = (salary: number) => at(salary, 0);
    expect(toExactString(sub(at(120000, 50000), salaryOnly(120000)))).toBe("15500.00");
    expect(toExactString(sub(at(400000, 50000), salaryOnly(400000)))).toBe("17500.00");
    // A slice that crosses a bracket is split, which the simulator gave as 16,729.
    expect(toExactString(sub(at(250000, 50000), salaryOnly(250000)))).toBe("16728.80");
  });

  it("charges a capital gain from securities, and takes the loss off first", () => {
    // Annex C: 40,000 of real gain at 25%, less a 15,000 loss from the year.
    const input = withPerson(pack2025, { personalExertionIncome: shekels(120000) }, {
      taxWithheld: shekels(9000),
    });
    const r = computeEstimate(
      {
        ...input,
        capitalGains: {
          buckets: [{ rateBps: 2500 as never, gain: shekels(40000) }],
          currentYearLoss: shekels(15000),
          carriedForwardLoss: ZERO,
          otherLosses: ZERO,
        },
      },
      pack2025,
    );
    if (isBlocked(r)) throw new Error(`blocked: ${r.needs.join(",")}`);
    // 13,435.20 on the salary plus 25% of 25,000.
    expect(toExactString(r.value.grossTax)).toBe("19685.20");
  });

  it("still refuses a capital loss that is not from securities", () => {
    const input = withPerson(pack2025, { personalExertionIncome: shekels(120000) }, {
      taxWithheld: shekels(9000),
    });
    const r = computeEstimate(
      {
        ...input,
        capitalGains: {
          buckets: [{ rateBps: 2500 as never, gain: shekels(40000) }],
          currentYearLoss: ZERO,
          carriedForwardLoss: ZERO,
          otherLosses: shekels(1),
        },
      },
      pack2025,
    );
    expect(isBlocked(r) && r.needs).toContain("capitalGains.otherLosses");
  });

  it("blocks above the surtax threshold instead of computing it", () => {
    const r = computeEstimate(
      withPerson(pack2025, { personalExertionIncome: shekels(800000) }, { taxWithheld: shekels(9000) }),
      pack2025,
    );
    expect(isBlocked(r) && r.reason).toBe("aboveSurtaxThreshold");
  });

  it("blocks when the case carries values the engine was told are out of scope", () => {
    const base = scenarioOne();
    const r = computeEstimate({ ...base, outOfScopeFieldKeys: ["taxableRetirement"] }, pack2025);
    expect(isBlocked(r) && r.needs).toEqual(["taxableRetirement"]);
  });

  it("blocks a mismatched year rather than using the wrong pack", () => {
    const r = computeEstimate(scenarioOne(loadYearPack(2024, DATA_ROOT)), pack2025);
    expect(isBlocked(r) && r.reason).toBe("yearNotSupported");
  });

  it("blocks when the sex that decides the resident point is unknown", () => {
    const r = computeEstimate(
      withPerson(
        pack2025,
        { personalExertionIncome: shekels(120000), creditPoints: { sex: null } as never },
        { taxWithheld: shekels(9000) },
      ),
      pack2025,
    );
    expect(isBlocked(r) && r.needs).toContain("person.sex");
  });
});

describe("the same scenario across the supported years", () => {
  // Same inputs, different brackets and point value, so the refund differs by year.
  // Checked twice: by hand off the printed bracket tables, and by an independent
  // script over the packs. 2022 for example is 7,740 + 4,687.20 + 1,824.
  const expected = [
    { year: 2021, gross: "14479.20", credit: "5886.00", balance: "406.80" },
    { year: 2022, gross: "14251.20", credit: "6021.00", balance: "769.80" },
    { year: 2023, gross: "13735.20", credit: "6345.00", balance: "1609.80" },
    { year: 2024, gross: "13435.20", credit: "6534.00", balance: "2098.80" },
    { year: 2025, gross: "13435.20", credit: "6534.00", balance: "2098.80" },
  ] as const;

  it.each(expected)("$year", ({ year, gross, credit, balance }) => {
    const pack = loadYearPack(year, DATA_ROOT);
    const e = mustCompute(computeEstimate(scenarioOne(pack), pack));
    expect(toExactString(e.grossTax)).toBe(gross);
    expect(toExactString(e.creditPointsValue)).toBe(credit);
    expect(toExactString(e.balance)).toBe(balance);
  });
});

describe("tax year 2020, the earliest year this build carries", () => {
  // Both figures below were read off the official 2020 simulator
  // (DochSchirim20.aspx?cur=1), which displays whole shekels. See
  // research/oracle/simulator.md.
  const pack2020 = loadYearPack(2020, DATA_ROOT);

  it("reproduces the simulator on a 200,000 salary", () => {
    const e = mustCompute(
      computeEstimate(
        withPerson(pack2020, { personalExertionIncome: shekels(200000) }, { taxWithheld: shekels(0) }),
        pack2020,
      ),
    );
    // 75,960 x 10% + 33,000 x 14% + 66,000 x 20% = 25,416, then the 25,040
    // left over at 31% = 7,762.40. The simulator displayed 33,178.
    expect(toExactString(e.grossTax)).toBe("33178.40");
    expect(toDisplayShekels(e.grossTax)).toBe(33178);
    // 2.25 points x 2,628, which the simulator showed as 5,913.
    expect(toExactString(e.creditPointsValue)).toBe("5913.00");
    expect(toExactString(e.taxAfterCredits)).toBe("27265.40");
    expect(e.direction).toBe("payment");
  });

  it("uses the pre-2022 children table, where a child of 6 to 17 is worth one point", () => {
    // Chapter H of the 2020 auxiliary board prints the totals per family
    // status: a married woman with a child aged 6-17 comes to 3.75 points,
    // which is her own 2.75 plus one for the child.
    const e = mustCompute(
      computeEstimate(
        withPerson(
          pack2020,
          {
            personalExertionIncome: shekels(200000),
            creditPoints: { sex: "female" as const, children: [
              {
                birthYear: 2010,
                column: "column1" as const,
                hasDisability: false,
                deferredPointFromBirthYear: false,
                deferredPointIntoThisYear: false,
              },
            ],
          },
          },
          { taxWithheld: shekels(0) },
        ),
        pack2020,
      ),
    );
    // 3.75 x 2,628
    expect(toExactString(e.creditPointsValue)).toBe("9855.00");
  });
});
