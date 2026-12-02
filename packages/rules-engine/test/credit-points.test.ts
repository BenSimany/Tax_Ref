import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isBlocked, type RuleResult } from "@tax/core-model";
import { loadYearPack } from "@tax/rules-data";
import {
  ageInTaxYear,
  creditPointsFor,
  donationCredit,
  emptyCreditPointInput,
  industrialShiftsCredit,
  institutionCareCredit,
  insuranceAndPensionCredit,
  settlementCredit,
  type InsuranceAndPensionPayments,
  pointsForChild,
  type ChildInput,
  type CreditPointInput,
} from "@tax/rules-engine";
import { shekels, toExactString, ZERO } from "@tax/core-model";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/tax", import.meta.url)));
const pack = (year: number) => loadYearPack(year, DATA_ROOT);

function must<T>(r: RuleResult<T>): T {
  if (isBlocked(r)) throw new Error(`blocked: ${r.reason} needs=${r.needs.join(",")} ${r.note ?? ""}`);
  return r.value;
}

function child(birthYear: number, over: Partial<ChildInput> = {}): ChildInput {
  return {
    birthYear,
    column: "column1",
    hasDisability: false,
    deferredPointFromBirthYear: false,
    deferredPointIntoThisYear: false,
    ...over,
  };
}

function resident(taxYear: number, over: Partial<CreditPointInput> = {}): CreditPointInput {
  return { ...emptyCreditPointInput(taxYear), resident: true, sex: "male", ...over };
}

describe("age in the tax year", () => {
  it("is the age the child reaches during the year, as the form words it", () => {
    expect(ageInTaxYear(2025, 2025)).toBe(0);
    expect(ageInTaxYear(2024, 2025)).toBe(1);
    expect(ageInTaxYear(2007, 2025)).toBe(18);
  });
});

describe("the children table differs by year, which is the biggest risk in the tool", () => {
  // A child born in 2023, read across the years. The entitlement changes because
  // three separate laws changed it, not because the child changed.
  const cases = [
    { year: 2023, age: 0, column1: 1.5, column2: 1.5 },
    { year: 2024, age: 1, column1: 4.5, column2: 4.5 },
    { year: 2025, age: 2, column1: 4.5, column2: 4.5 },
  ] as const;

  it.each(cases)("a child born in 2023 in tax year $year", ({ year, age, column1, column2 }) => {
    const table = pack(year).creditPoints.children;
    expect(ageInTaxYear(2023, year)).toBe(age);
    expect(must(pointsForChild(table, "column1", 2023, year))).toBe(column1);
    expect(must(pointsForChild(table, "column2", 2023, year))).toBe(column2);
  });

  it("a one year old is worth 2.5 points in 2023 and 4.5 in 2024", () => {
    expect(must(pointsForChild(pack(2023).creditPoints.children, "column1", 2022, 2023))).toBe(2.5);
    expect(must(pointsForChild(pack(2024).creditPoints.children, "column1", 2023, 2024))).toBe(4.5);
  });

  it("a ten year old gains a point in 2022 and keeps it", () => {
    expect(must(pointsForChild(pack(2021).creditPoints.children, "column1", 2011, 2021))).toBe(1);
    expect(must(pointsForChild(pack(2022).creditPoints.children, "column1", 2012, 2022))).toBe(2);
    expect(must(pointsForChild(pack(2025).creditPoints.children, "column1", 2015, 2025))).toBe(2);
  });

  it("a fifteen year old gains a point only from 2024", () => {
    // 2021-2023 the extra point stopped at 12.
    expect(must(pointsForChild(pack(2023).creditPoints.children, "column1", 2008, 2023))).toBe(1);
    expect(must(pointsForChild(pack(2024).creditPoints.children, "column1", 2009, 2024))).toBe(2);
  });

  it("gives column 2 less from age six, and nothing at eighteen", () => {
    const table = pack(2025).creditPoints.children;
    expect(must(pointsForChild(table, "column1", 2015, 2025))).toBe(2);
    expect(must(pointsForChild(table, "column2", 2015, 2025))).toBe(1);
    expect(must(pointsForChild(table, "column1", 2007, 2025))).toBe(0.5);
    expect(must(pointsForChild(table, "column2", 2007, 2025))).toBe(0);
  });

  it("gives nothing for a child past every band, and nothing before birth", () => {
    const table = pack(2025).creditPoints.children;
    expect(must(pointsForChild(table, "column1", 2006, 2025))).toBe(0);
    expect(must(pointsForChild(table, "column1", 2026, 2025))).toBe(0);
  });

  it("blocks on an age inside the covered range with no band, rather than scoring zero", () => {
    const broken = { column1: { born: 1, "6-17": 1 }, column2: {} };
    // Age 3 sits below the highest covered age but no band covers it.
    const r = pointsForChild(broken, "column1", 2022, 2025);
    expect(isBlocked(r) && r.reason).toBe("ruleUnverified");
  });
});

describe("the deferral of a birth-year point, fields 361 and 362", () => {
  it("moves one point out of the birth year", () => {
    const i = resident(2025, { children: [child(2025, { deferredPointFromBirthYear: true })] });
    // 2.25 resident + (2.5 - 1) for the child
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(3.75, 6);
  });

  it("adds it back in the following year", () => {
    const i = resident(2025, { children: [child(2024, { deferredPointIntoThisYear: true })] });
    // 2.25 resident + 4.5 for a one year old + 1 deferred in
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(7.75, 6);
  });
});

describe("resident points", () => {
  it("gives 2.25 to a man and 2.75 to a woman", () => {
    expect(must(creditPointsFor(resident(2025), pack(2025))).twelfths).toBe(27);
    expect(must(creditPointsFor(resident(2025, { sex: "female" }), pack(2025))).twelfths).toBe(33);
  });

  it("gives nothing to a non resident", () => {
    const i = { ...emptyCreditPointInput(2025), resident: false, sex: "male" as const };
    expect(must(creditPointsFor(i, pack(2025))).twelfths).toBe(0);
  });
});

describe("other personal entitlements", () => {
  it("adds the single parent point only when no household is shared", () => {
    const yes = resident(2025, { singleParentHousehold: true, sharesHouseholdWithAnother: false });
    const no = resident(2025, { singleParentHousehold: true, sharesHouseholdWithAnother: true });
    expect(must(creditPointsFor(yes, pack(2025))).points).toBeCloseTo(3.25, 6);
    expect(must(creditPointsFor(no, pack(2025))).points).toBeCloseTo(2.25, 6);
  });

  it("adds a point per child whose maintenance is borne without custody", () => {
    const i = resident(2025, { maintainsChildrenNotInCustody: 2 });
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(4.25, 6);
  });

  it("adds the alimony point", () => {
    const i = resident(2025, { paysAlimonyAndRemarried: true });
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(3.25, 6);
  });

  it("adds two points for a child with a disability on top of the age band", () => {
    const i = resident(2025, { children: [child(2015, { hasDisability: true })] });
    // 2.25 + 2 for the age band + 2 for the disability
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(6.25, 6);
  });
});

describe("new immigrant", () => {
  it("counts the quarter-point months of the first eighteen months", () => {
    // Arrived July 2021, so six months of 2021 fall in the first segment.
    const first = resident(2021, { newImmigrant: { arrivalYear: 2021, arrivalMonth: 7 } });
    expect(must(creditPointsFor(first, pack(2021))).points).toBeCloseTo(2.25 + 6 * 0.25, 6);

    // All of 2022 is still inside the first eighteen months: twelve quarters.
    const second = resident(2022, { newImmigrant: { arrivalYear: 2021, arrivalMonth: 7 } });
    expect(must(creditPointsFor(second, pack(2022))).points).toBeCloseTo(2.25 + 3, 6);
  });

  it("moves to the sixth-point segment after eighteen months", () => {
    // Months 19 to 30 of the schedule fall in 2023 for a July 2021 arrival.
    const i = resident(2023, { newImmigrant: { arrivalYear: 2021, arrivalMonth: 7 } });
    expect(must(creditPointsFor(i, pack(2023))).points).toBeCloseTo(2.25 + 12 / 6, 6);
  });

  it("follows the longer schedule for arrivals from 2022", () => {
    // Section 69 of "דע זכויותיך": 54 months in four segments, a twelfth a
    // month for the first twelve, then a quarter for eighteen, then a sixth
    // for twelve, then a twelfth for twelve. 8.5 points over the whole period.
    const at = (taxYear: 2022 | 2023 | 2024 | 2025) =>
      must(
        creditPointsFor(
          { ...resident(taxYear, { newImmigrant: { arrivalYear: 2022, arrivalMonth: 1 } }), taxYear },
          pack(taxYear),
        ),
      ).points - 2.25;
    // 2022 is months 1 to 12, all at a twelfth.
    expect(at(2022)).toBeCloseTo(1, 6);
    // 2023 is months 13 to 24, all at a quarter.
    expect(at(2023)).toBeCloseTo(3, 6);
    // 2024 is months 25 to 36: six more at a quarter, then six at a sixth.
    expect(at(2024)).toBeCloseTo(6 / 4 + 6 / 6, 6);
    // 2025 is months 37 to 48: six at a sixth, then six at a twelfth.
    expect(at(2025)).toBeCloseTo(6 / 6 + 6 / 12, 6);
    // The four segments add up to the 8.5 points the booklet prints.
    expect(at(2022) + at(2023) + at(2024) + at(2025)).toBeCloseTo(1 + 4.5 + 2 + 0.5, 6);
  });

  it("gives nothing once the schedule is exhausted", () => {
    // Arrived 2015, long past the 42 months.
    const i = resident(2025, { newImmigrant: { arrivalYear: 2015, arrivalMonth: 1 } });
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(2.25, 6);
  });
});

describe("degree points, two regimes split on the finish year", () => {
  const degree = (over: Partial<CreditPointInput["degrees"][number]> = {}) => ({
    kind: "bachelor" as const,
    finishYear: 2022,
    studyYears: null,
    chosenYear: null,
    internshipFinishYear: null,
    alreadyUsedYears: [],
    ...over,
  });

  it("under the temporary order gives one point in one year of the taxpayer's choice", () => {
    // Finished 2022, taken in 2023 by default, so nothing in 2025.
    const i2025 = resident(2025, { degrees: [degree({ finishYear: 2022 })] });
    expect(must(creditPointsFor(i2025, pack(2025))).points).toBeCloseTo(2.25, 6);

    // Finished 2022 and deferred to the second year: 2024.
    const i2024 = resident(2024, { degrees: [degree({ finishYear: 2022, chosenYear: 2024 })] });
    expect(must(creditPointsFor(i2024, pack(2024))).points).toBeCloseTo(3.25, 6);
  });

  it("rejects a chosen year the temporary order does not allow", () => {
    const i = resident(2025, { degrees: [degree({ finishYear: 2022, chosenYear: 2025 })] });
    const r = creditPointsFor(i, pack(2025));
    expect(isBlocked(r) && r.needs).toContain("degree.chosenYear");
  });

  it("from 2023 spreads a point over as many years as the studies took", () => {
    // Finished 2023 after three years: entitled in 2024, 2025 and 2026.
    const i = resident(2025, { degrees: [degree({ finishYear: 2023, studyYears: 3 })] });
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(3.25, 6);

    // Finished 2023 after one year: entitled in 2024 only, so nothing in 2025.
    const one = resident(2025, { degrees: [degree({ finishYear: 2023, studyYears: 1 })] });
    expect(must(creditPointsFor(one, pack(2025))).points).toBeCloseTo(2.25, 6);
  });

  it("caps a bachelor at three years of entitlement however long the studies took", () => {
    // Finished 2021 after six years: entitled 2022, 2023, 2024 only, so nothing in 2025.
    const capped = resident(2025, { degrees: [degree({ finishYear: 2023, studyYears: 6 })] });
    // 2023 + 1 = 2024, so 2024, 2025 and 2026 are the three entitled years.
    expect(must(creditPointsFor(capped, pack(2025))).points).toBeCloseTo(3.25, 6);

    const past = resident(2025, { degrees: [degree({ finishYear: 2021, studyYears: 6 })] });
    // Entitled 2022, 2023, 2024. Nothing left in 2025.
    expect(must(creditPointsFor(past, pack(2025))).points).toBeCloseTo(2.25, 6);
  });

  it("gives a master half a point, for up to two years", () => {
    const master = resident(2025, { degrees: [degree({ kind: "master", finishYear: 2023, studyYears: 2 })] });
    expect(must(creditPointsFor(master, pack(2025))).points).toBeCloseTo(2.75, 6);

    const expired = resident(2025, { degrees: [degree({ kind: "master", finishYear: 2021, studyYears: 2 })] });
    // Entitled 2022 and 2023 only.
    expect(must(creditPointsFor(expired, pack(2025))).points).toBeCloseTo(2.25, 6);
  });

  it("asks for the number of study years under the post-2022 regime", () => {
    const i = resident(2025, { degrees: [degree({ finishYear: 2023, studyYears: null })] });
    const r = creditPointsFor(i, pack(2025));
    expect(isBlocked(r) && r.needs).toContain("degree.studyYears");
  });

  it("defers the start to the year after the internship ended", () => {
    const i = resident(2025, {
      degrees: [degree({ finishYear: 2023, studyYears: 3, internshipFinishYear: 2024 })],
    });
    // Entitlement runs 2025, 2026, 2027.
    expect(must(creditPointsFor(i, pack(2025))).points).toBeCloseTo(3.25, 6);
  });

  it("blocks a doctorate, whose spread over years is not verified", () => {
    const i = resident(2025, { degrees: [degree({ kind: "doctorMedicine", finishYear: 2023, studyYears: 6 })] });
    const r = creditPointsFor(i, pack(2025));
    expect(isBlocked(r) && r.needs).toContain("creditPoints.degree.doctorate");
  });

  it("blocks studies finished before the temporary order began", () => {
    const i = resident(2025, { degrees: [degree({ finishYear: 2010 })] });
    const r = creditPointsFor(i, pack(2025));
    expect(isBlocked(r) && r.needs).toContain("creditPoints.degree.beforeTemporaryOrder");
  });
});

describe("section 39A, the discharged soldier", () => {
  // Every expectation here was produced by the official simulator before it was
  // written down; the runs are in research/oracle/simulator.md.
  const soldier = (over: Record<string, unknown>) =>
    resident(2025, { dischargedSoldier: { dischargeYear: 2022, dischargeMonth: 8, serviceMonths: 30, ...over } });

  it("gives a sixth of a point for each entitled month after full service", () => {
    // Discharged 8/2022, so the window is 9/2022 to 8/2025: eight months of 2025.
    const r = must(creditPointsFor(soldier({}), pack(2025)));
    expect(r.twelfths).toBe(27 + 16);
  });

  it("gives a twelfth a month after short service", () => {
    const r = must(creditPointsFor(soldier({ serviceMonths: 15 }), pack(2025)));
    expect(r.twelfths).toBe(27 + 8);
  });

  it("uses the lower threshold of 22 months for a woman", () => {
    const i = resident(2025, {
      sex: "female",
      dischargedSoldier: { dischargeYear: 2022, dischargeMonth: 8, serviceMonths: 22 },
    });
    // 2.75 resident points plus eight entitled months at a sixth.
    expect(must(creditPointsFor(i, pack(2025))).twelfths).toBe(33 + 16);
  });

  it("gives a full two points when the whole year is inside the window", () => {
    const r = must(creditPointsFor(soldier({ dischargeYear: 2024, dischargeMonth: 12 }), pack(2025)));
    expect(r.twelfths).toBe(27 + 24);
  });

  it("counts from the month after discharge in the discharge year itself", () => {
    const r = must(creditPointsFor(soldier({ dischargeYear: 2025, dischargeMonth: 3 }), pack(2025)));
    expect(r.twelfths).toBe(27 + 18);
  });

  it("gives nothing once the thirty six months have run out", () => {
    const r = must(creditPointsFor(soldier({ dischargeYear: 2021, dischargeMonth: 9 }), pack(2025)));
    expect(r.twelfths).toBe(27);
  });

  it("refuses a service shorter than the minimum, which it cannot tell from a medical discharge", () => {
    const r = creditPointsFor(soldier({ serviceMonths: 6 }), pack(2025));
    expect(isBlocked(r) && r.needs).toContain("dischargedSoldier.serviceMonths");
  });
});

describe("the youth point", () => {
  it("gives one point in the year the taxpayer is 16 or 17, by year of birth alone", () => {
    for (const [birthYear, extra] of [[2010, 0], [2009, 12], [2008, 12], [2007, 0]] as const) {
      const i = resident(2025, { birthYear });
      expect(must(creditPointsFor(i, pack(2025))).twelfths, String(birthYear)).toBe(27 + extra);
    }
  });
});

describe("section 44, keeping a relative in an institution", () => {
  const at = (paid: number, income: number, disabledIncome: number | null, hasSpouse = false) =>
    institutionCareCredit(
      {
        paid: shekels(paid),
        disabledPersonIncome: disabledIncome === null ? null : shekels(disabledIncome),
        disabledPersonHasSpouse: hasSpouse,
      },
      shekels(income),
      pack(2025),
    );

  it("follows the worked example in the official booklet", () => {
    // Income 80,000, paid 14,000, floor 12.5% of income is 10,000, and the
    // credit is 35% of the 4,000 above it.
    expect(toExactString(must(at(14000, 80000, 50000)))).toBe("1400.00");
  });

  it("gives nothing when the expense is under the floor", () => {
    expect(must(at(9000, 80000, 50000))).toBe(ZERO);
  });

  it("gives nothing once the disabled person's income passes the ceiling", () => {
    // 188,000 for someone without a spouse, 301,000 with one.
    expect(must(at(14000, 80000, 200000))).toBe(ZERO);
    expect(toExactString(must(at(14000, 80000, 200000, true)))).toBe("1400.00");
    expect(must(at(14000, 80000, 350000, true))).toBe(ZERO);
  });

  it("refuses when that income is not stated, rather than assuming it is low", () => {
    const r = at(14000, 80000, null);
    expect(isBlocked(r) && r.needs).toContain("institutionCare.disabledPersonIncome");
  });

  it("computes in every shipped year, now that 2020 and 2021 have their ceilings", () => {
    // The לוח עזר never printed these two years' ceilings, which is why the
    // rule used to block. The annual "דע זכויותיך" of each year does print
    // them: 170,000/272,000 for 2020 and 169,000/270,000 for 2021.
    for (const year of [2020, 2021, 2022, 2023, 2024, 2025]) {
      const p = pack(year);
      const r = institutionCareCredit(
        { paid: shekels(14000), disabledPersonIncome: shekels(50000), disabledPersonHasSpouse: false },
        shekels(80000),
        p,
      );
      // 35% of (14,000 - 12.5% of 80,000) = 35% of 4,000, in every year.
      expect(toExactString(must(r)), String(year)).toBe("1400.00");
    }
  });

  it("still blocks when a pack arrives without the ceiling", () => {
    // The blocking path has to stay covered even though no shipped year
    // exercises it any more.
    const p = pack(2025);
    const { relativeInInstitutionIndividual: _dropped, ...rest } = p.ceilings;
    const withoutCeiling = { ...p, ceilings: rest } as typeof p;
    const r = institutionCareCredit(
      { paid: shekels(14000), disabledPersonIncome: shekels(50000), disabledPersonHasSpouse: false },
      shekels(80000),
      withoutCeiling,
    );
    expect(isBlocked(r) && r.needs).toContain("institutionCredit");
  });

  it("uses each year's own ceiling on the supported person's income", () => {
    // 169,000 in 2021 but 188,000 in 2025, so an income of 175,000 is over the
    // line in one year and under it in the other.
    const income = shekels(175000);
    const at2021 = institutionCareCredit(
      { paid: shekels(14000), disabledPersonIncome: income, disabledPersonHasSpouse: false },
      shekels(80000),
      pack(2021),
    );
    const at2025 = institutionCareCredit(
      { paid: shekels(14000), disabledPersonIncome: income, disabledPersonHasSpouse: false },
      shekels(80000),
      pack(2025),
    );
    expect(must(at2021)).toBe(ZERO);
    expect(toExactString(must(at2025))).toBe("1400.00");
  });
});

describe("the settlement discount", () => {
  it("is a credit against the tax, not a credit point", () => {
    // Confirmed on the official simulator: 8% of a 120,000 salary for twelve
    // months is 9,600, the months prorate the income and not the ceiling, and
    // the credit never exceeds the gross tax.
    const at = (income: number, months: number, bps: number, ceiling: number, gross: number) =>
      settlementCredit(
        shekels(income),
        shekels(gross),
        {
          name: "יישוב",
          discountBps: bps as never,
          incomeCeiling: shekels(ceiling),
          months,
        },
        pack(2025),
      );
    expect(toExactString(must(at(120000, 12, 800, 186000, 100000)))).toBe("9600.00");
    expect(toExactString(must(at(400000, 12, 800, 186000, 100000)))).toBe("14880.00");
    expect(toExactString(must(at(400000, 6, 800, 186000, 100000)))).toBe("7440.00");
    expect(toExactString(must(at(120000, 6, 800, 186000, 100000)))).toBe("4800.00");
    // Capped by the gross tax.
    expect(toExactString(must(at(120000, 12, 2000, 186000, 13000)))).toBe("13000.00");
  });

  it("refuses a month count that is not a month count", () => {
    for (const months of [0, 13]) {
      const r = settlementCredit(
        shekels(120000),
        shekels(100000),
        { name: "יישוב", discountBps: 800 as never, incomeCeiling: shekels(186000), months },
        pack(2025),
      );
      expect(isBlocked(r), String(months)).toBe(true);
    }
  });
});

describe("credits against tax", () => {
  it("gives no donation credit below the year's minimum", () => {
    // 2025 minimum is 207 shekels.
    const r = donationCredit(shekels(200), shekels(120000), pack(2025));
    expect(toExactString(must(r))).toBe("0.00");
    expect(must(donationCredit(ZERO, shekels(120000), pack(2025)))).toBe(ZERO);
  });

  it("gives 35% above the minimum", () => {
    expect(toExactString(must(donationCredit(shekels(1000), shekels(120000), pack(2025))))).toBe("350.00");
  });

  it("caps the donation at 30% of taxable income", () => {
    // 30% of 10,000 is 3,000, so a 5,000 donation is capped and the credit is 1,050.
    expect(toExactString(must(donationCredit(shekels(5000), shekels(10000), pack(2025))))).toBe("1050.00");
  });

  it("applies the shift credit up to the income ceiling and the credit cap", () => {
    // 15% of 50,000 is 7,500, below the 12,540 cap.
    expect(toExactString(must(industrialShiftsCredit(shekels(50000), pack(2025))))).toBe("7500.00");
    // Above the 143,040 income ceiling the credit stops at the cap.
    expect(toExactString(must(industrialShiftsCredit(shekels(500000), pack(2025))))).toBe("12540.00");
  });

  it("computes the section 45A credits, which share one allowance", () => {
    // Every number here came out of the official simulator before it was
    // written down. Salary 120,000 in 2025: the employment ceiling is 116,400,
    // so the shared allowance is 7% of it, 8,148.
    const at = (payments: Partial<InsuranceAndPensionPayments>) =>
      must(
        insuranceAndPensionCredit(
          { lifeInsuranceRisk: ZERO, survivorsPension: ZERO, pensionEmployeeMember: ZERO, ...payments },
          shekels(120000),
          pack(2025),
        ),
      );

    // The simulator prints whole shekels; the engine keeps agorot, so a figure
    // like 611.10 here is the 611 the simulator showed.
    // Life insurance alone: 25% of 5% of 116,400.
    expect(toExactString(at({ lifeInsuranceRisk: shekels(20000) }).credit)).toBe("1455.00");
    // Survivors alone: 35% of 1.5% of 116,400.
    expect(toExactString(at({ survivorsPension: shekels(20000) }).credit)).toBe("611.10");
    // Both: survivors first at the higher rate, life takes what is left of 5%.
    expect(
      toExactString(at({ lifeInsuranceRisk: shekels(20000), survivorsPension: shekels(20000) }).credit),
    ).toBe("1629.60");
    // Pension under the favoured-member minimum: 35% up to the whole 7%.
    expect(toExactString(at({ pensionEmployeeMember: shekels(7000) }).credit)).toBe("2450.00");
    expect(toExactString(at({ pensionEmployeeMember: shekels(20000) }).credit)).toBe("2851.80");
    // Pension plus insurance share the one allowance.
    expect(
      toExactString(at({ pensionEmployeeMember: shekels(3000), lifeInsuranceRisk: shekels(20000) }).credit),
    ).toBe("2337.00");
  });

  it("drops the credit once the taxpayer becomes a favoured member", () => {
    // This is the part that looks like a bug and is not: contributing 24,069 or
    // more switches the allowance from 7% of 116,400 to 5% of the salary, so a
    // larger contribution earns a SMALLER credit. Confirmed on the simulator.
    const at = (paid: number) =>
      must(
        insuranceAndPensionCredit(
          { lifeInsuranceRisk: ZERO, survivorsPension: ZERO, pensionEmployeeMember: shekels(paid) },
          shekels(120000),
          pack(2025),
        ),
      );
    expect(at(24068).favouredMember).toBe(false);
    expect(toExactString(at(24068).credit)).toBe("2851.80");
    expect(at(24069).favouredMember).toBe(true);
    expect(toExactString(at(24069).credit)).toBe("2100.00");
  });

  it("falls back to the minimum saving amount, and then the sub-caps stop binding", () => {
    const at = (year: 2022 | 2025, salary: number, payments: Partial<InsuranceAndPensionPayments>) =>
      must(
        insuranceAndPensionCredit(
          { lifeInsuranceRisk: ZERO, survivorsPension: ZERO, pensionEmployeeMember: ZERO, ...payments },
          shekels(salary),
          pack(year),
        ),
      ).credit;

    // 2025, salary 30,000: 7% is 2,100, under the 2,268 minimum, so the whole
    // computation falls back to 2,268 and the 5% and 1.5% caps do not apply.
    expect(toExactString(at(2025, 30000, { lifeInsuranceRisk: shekels(10000) }))).toBe("567.00");
    expect(toExactString(at(2025, 30000, { survivorsPension: shekels(30000) }))).toBe("793.80");
    expect(
      toExactString(at(2025, 30000, { survivorsPension: shekels(1000), lifeInsuranceRisk: shekels(10000) })),
    ).toBe("667.00");

    // The same salary in 2022, where the minimum is 2,076 and 7% of 30,000
    // clears it, so the 5% cap binds after all and the credit is smaller.
    expect(toExactString(at(2022, 30000, { lifeInsuranceRisk: shekels(30000) }))).toBe("375.00");

    // Just above the fallback, both sub-caps bind again.
    expect(toExactString(at(2025, 50000, { survivorsPension: shekels(30000) }))).toBe("262.50");
    expect(toExactString(at(2025, 80000, { lifeInsuranceRisk: shekels(30000) }))).toBe("1000.00");
  });

  it("sums the three parts before dividing, so no agora is lost between them", () => {
    // Salary 50,000 with 1,000 of survivors cover and uncapped life insurance:
    // 262.50 plus 437.50. The simulator shows 700 for this case.
    const r = must(
      insuranceAndPensionCredit(
        {
          lifeInsuranceRisk: shekels(30000),
          survivorsPension: shekels(1000),
          pensionEmployeeMember: ZERO,
        },
        shekels(50000),
        pack(2025),
      ),
    );
    expect(toExactString(r.credit)).toBe("700.00");
  });

  it("holds in a second year, where every constant is different", () => {
    // 2022: employment ceiling 106,800 and favoured-member minimum 20,258.
    const at = (payments: Partial<InsuranceAndPensionPayments>, year: 2022) =>
      must(
        insuranceAndPensionCredit(
          { lifeInsuranceRisk: ZERO, survivorsPension: ZERO, pensionEmployeeMember: ZERO, ...payments },
          shekels(120000),
          pack(year),
        ),
      );
    expect(toExactString(at({ lifeInsuranceRisk: shekels(20000) }, 2022).credit)).toBe("1335.00");
    expect(toExactString(at({ survivorsPension: shekels(20000) }, 2022).credit)).toBe("560.70");
    expect(toExactString(at({ pensionEmployeeMember: shekels(20257) }, 2022).credit)).toBe("2616.60");
    expect(toExactString(at({ pensionEmployeeMember: shekels(20258) }, 2022).credit)).toBe("2100.00");
  });
});
