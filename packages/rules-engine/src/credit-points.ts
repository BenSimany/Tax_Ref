/**
 * Credit points. Every entitlement comes from the year pack; this module only
 * decides which entries apply and sums them in quarter points (spec 7.2).
 *
 * Anything the pack marks unverified blocks instead of scoring zero.
 */
import {
  blocked,
  computed,
  isBlocked,
  pointsToTwelfths,
  type RuleResult,
  type TraceStep,
} from "@tax/core-model";
import type { YearPack } from "@tax/rules-data";
import { isRuleVerified } from "@tax/rules-data";
import { pointsForChild, type ChildColumn } from "./children-bands.js";

export type ChildInput = {
  birthYear: number;
  /** Which column of the form's children table, per custody (spec 3.1). */
  column: ChildColumn;
  hasDisability: boolean;
  /** Fields 361/362: the mother moved one point from the birth year to the next. */
  deferredPointFromBirthYear: boolean;
  /** True when this child's point was deferred INTO this tax year from the previous one. */
  deferredPointIntoThisYear: boolean;
};

export type DegreeKind = "bachelor" | "master" | "vocationalCertificate" | "doctorMedicine" | "directTrackDoctorate";

export type DegreeInput = {
  kind: DegreeKind;
  /** The tax year the studies ended. Decides which regime applies. */
  finishYear: number;
  /** Number of academic years of study. Needed under the post-2022 regime. */
  studyYears: number | null;
  /** Under the temporary order the taxpayer could pick year+1 or year+2. */
  chosenYear: number | null;
  /** Internship end year, when the entitlement was deferred. */
  internshipFinishYear: number | null;
  /** Whether the point was already used in an earlier year. */
  alreadyUsedYears: readonly number[];
};

export type CreditPointInput = {
  taxYear: number;
  resident: boolean;
  sex: "male" | "female" | null;
  children: readonly ChildInput[];
  /** Field 026. */
  singleParentHousehold: boolean;
  /** Field 026 follow-up: sharing a household with another individual removes the point. */
  sharesHouseholdWithAnother: boolean;
  /** Fields 029/129. */
  maintainsChildrenNotInCustody: number;
  /** Fields 028/153. */
  paysAlimonyAndRemarried: boolean;
  /** Year of birth. Decides the section 40B youth point; the month does not matter. */
  birthYear: number | null;
  /** Fields 224/324 for the discharge date and 024/124 for full months served. */
  dischargedSoldier: {
    dischargeYear: number;
    /** 1 to 12. The entitlement window opens the month AFTER this one. */
    dischargeMonth: number;
    serviceMonths: number;
  } | null;
  newImmigrant: { arrivalYear: number; arrivalMonth: number } | null;
  degrees: readonly DegreeInput[];
};

export type CreditPointBreakdown = {
  /**
   * Total in twelfths of a point. Twelfths rather than quarters because
   * section 39A hands out sixths and twelfths, which a quarter cannot express.
   */
  twelfths: number;
  points: number;
};

/** Resident and travel-to-work points. 2.25 for a man, 2.75 for a woman. */
function residentPoints(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  if (!input.resident) return computed(0, []);
  if (!isRuleVerified(pack, "creditPoints.resident")) {
    return blocked("ruleUnverified", ["creditPoints.resident"]);
  }
  if (input.sex === null) {
    return blocked("missingInput", ["person.sex"], "נקודת הזיכוי לאישה תלויה במין הנישום לפי הטופס");
  }
  return computed(pack.creditPoints.resident[input.sex], []);
}

function childrenPoints(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  if (!isRuleVerified(pack, "creditPoints.children")) {
    return blocked("ruleUnverified", ["creditPoints.children"]);
  }
  const table = pack.creditPoints.children;
  let total = 0;
  for (const child of input.children) {
    const result = pointsForChild(table, child.column, child.birthYear, input.taxYear);
    if (isBlocked(result)) return result;
    let points = result.value;

    // Fields 361/362: one point moved out of the birth year into the next year.
    if (child.deferredPointFromBirthYear && child.birthYear === input.taxYear) {
      points -= 1;
    }
    if (child.deferredPointIntoThisYear && child.birthYear === input.taxYear - 1) {
      points += 1;
    }

    if (child.hasDisability) {
      points += pack.creditPoints.disabledChild.points;
    }
    total += points;
  }
  return computed(total, []);
}

/**
 * New immigrant points. Verified only for arrivals up to 31.12.2021; the
 * schedule for later arrivals is partial in the pack and therefore blocks.
 */
function newImmigrantPoints(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  const immigrant = input.newImmigrant;
  if (immigrant === null) return computed(0, []);

  const rules = pack.creditPoints.newImmigrant;
  const arrivedFrom2022 = immigrant.arrivalYear >= rules.scheduleSplitYear;
  if (arrivedFrom2022) {
    if (rules.arrivedFrom20220101Status !== "verified") {
      return blocked(
        "ruleUnverified",
        ["creditPoints.newImmigrant.scheduleFrom2022"],
        rules.arrivedFrom20220101Note ?? "לוח הזכאות לעולים מ-2022 טרם אומת במלואו",
      );
    }
  }
  const segments = arrivedFrom2022 ? rules.arrivedFrom20220101 : rules.arrivedUpTo20211231;

  // Month 1 is the month of arrival. Count how many months of the tax year fall
  // in each segment of the schedule.
  const firstMonthIndex = (input.taxYear - immigrant.arrivalYear) * 12 - immigrant.arrivalMonth + 1;
  let points = 0;
  for (let monthOfYear = 0; monthOfYear < 12; monthOfYear += 1) {
    const monthsSinceArrival = firstMonthIndex + monthOfYear + 1;
    if (monthsSinceArrival < 1) continue;
    let consumed = 0;
    for (const segment of segments) {
      if (monthsSinceArrival <= consumed + segment.months) {
        points += segment.pointsPerMonth;
        break;
      }
      consumed += segment.months;
    }
  }
  // The schedule is built from twelfths, sixths and quarters, so the total
  // lands on a twelfth. Guard anyway rather than trust the arithmetic.
  const rounded = Math.round(points * 12) / 12;
  if (Math.abs(rounded - points) > 1e-6) {
    return blocked(
      "ruleUnverified",
      ["creditPoints.newImmigrant"],
      "סכום הזכאות אינו נופל על שתים-עשרה-ית נקודה",
    );
  }
  return computed(rounded, []);
}

/**
 * Degree points. Two regimes, split on the finish year: the temporary order for
 * studies finished 2014-2022, and the original sections from 2023 (spec 7.2).
 */
function degreePoints(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  if (input.degrees.length === 0) return computed(0, []);
  const rules = pack.creditPoints.degree;
  let total = 0;

  for (const degree of input.degrees) {
    if (degree.kind === "doctorMedicine" || degree.kind === "directTrackDoctorate") {
      return blocked(
        "outOfScope",
        ["creditPoints.degree.doctorate"],
        "זכאות לתואר שלישי ברפואה או במסלול ישיר נפרסת על כמה שנים ובשיעורים שונים, וטרם אומתה מול הסימולטור",
      );
    }
    if (degree.alreadyUsedYears.includes(input.taxYear)) {
      return blocked("conflictingValues", ["degree.alreadyUsedYears"], "השנה הזו סומנה גם כנוצלה וגם כנדרשת");
    }

    const bounds = rules.regimeBoundaries;
    const temporaryOrder =
      degree.finishYear >= bounds.temporaryOrderFromYear && degree.finishYear <= bounds.temporaryOrderToYear;
    // The first tax year the entitlement can be taken is the year after the
    // studies ended, or after the internship ended when it was deferred.
    const baseYear = degree.internshipFinishYear ?? degree.finishYear;

    if (temporaryOrder) {
      const entitlement = rules.finishedBetween20140101And20221231[
        degree.kind === "vocationalCertificate" ? "bachelor" : degree.kind
      ];
      const points = entitlement.points ?? 0;
      // One year of entitlement, which the taxpayer takes in year+1 or year+2.
      const chosen = degree.chosenYear ?? baseYear + 1;
      if (chosen !== baseYear + 1 && chosen !== baseYear + 2) {
        return blocked(
          "ambiguousInput",
          ["degree.chosenYear"],
          "לפי הוראת השעה הזכאות היא בשנה שלאחר הסיום או בשנה שלאחריה בלבד",
        );
      }
      if (input.taxYear === chosen) total += points;
      continue;
    }

    if (degree.finishYear < bounds.temporaryOrderFromYear) {
      return blocked(
        "outOfScope",
        ["creditPoints.degree.beforeTemporaryOrder"],
        `זכאות למי שסיים לימודים לפני ${bounds.temporaryOrderFromYear} טרם אומתה`,
      );
    }

    // From 2023: one point (or half) per tax year, for as many years as the
    // taxpayer studied, capped by the law.
    const entitlement = rules.finishedFrom20230101[degree.kind];
    const perYear = entitlement.pointsPerYear ?? 0;
    const maxYears = entitlement.maxYears ?? 0;
    if (degree.studyYears === null) {
      return blocked(
        "missingInput",
        ["degree.studyYears"],
        "מ-2023 מספר שנות הזכאות שווה למספר שנות הלימוד, ולכן נדרש מספר שנות הלימוד",
      );
    }
    if (degree.studyYears < 1) {
      return blocked("ambiguousInput", ["degree.studyYears"], "מספר שנות הלימוד חייב להיות אחד או יותר");
    }
    const years = Math.min(degree.studyYears, maxYears);
    const firstYear = baseYear + 1;
    if (input.taxYear >= firstYear && input.taxYear < firstYear + years) {
      total += perYear;
    }
  }

  return computed(total, []);
}

/**
 * Section 39A, the discharged-soldier credit, in twelfths of a point.
 *
 * The entitlement runs for 36 months starting the month AFTER discharge, and
 * each month inside that window and inside the tax year earns a sixth of a
 * point after full service or a twelfth after short service. Verified against
 * the official simulator across six discharge dates; see
 * research/oracle/simulator.md.
 */
function dischargedSoldierTwelfths(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  const soldier = input.dischargedSoldier;
  if (soldier === null) return computed(0, []);

  const rules = pack.creditPoints.dischargedSoldier;
  if (
    rules.status !== "verified" ||
    rules.entitlementMonths === undefined ||
    rules.fullServiceMonths === undefined ||
    rules.twelfthsPerMonth === undefined ||
    rules.minimumServiceMonths === undefined
  ) {
    return blocked("ruleUnverified", ["creditPoints.dischargedSoldier"], rules.note);
  }
  if (input.sex === null) {
    return blocked(
      "missingInput",
      ["person.sex"],
      "סף השירות המלא שונה לגבר ולאישה, ולכן נדרש מין הנישום",
    );
  }
  if (soldier.dischargeMonth < 1 || soldier.dischargeMonth > 12) {
    return blocked("ambiguousInput", ["dischargedSoldier.dischargeMonth"], "חודש השחרור חייב להיות בין 1 ל-12");
  }
  if (soldier.serviceMonths < 0) {
    return blocked("ambiguousInput", ["dischargedSoldier.serviceMonths"], "מספר חודשי השירות אינו יכול להיות שלילי");
  }
  if (soldier.serviceMonths < rules.minimumServiceMonths) {
    // Below the minimum the only route is a discharge on health or disability
    // grounds, which the form does not record and we cannot tell apart.
    return blocked(
      "ambiguousInput",
      ["dischargedSoldier.serviceMonths"],
      `שירות קצר מ-${rules.minimumServiceMonths} חודשים מזכה רק בשחרור מטעמי בריאות או נכות, ` +
        "ואין בטופס שדה שמבחין בין המקרים",
    );
  }

  // Absolute month numbers make the overlap a plain intersection of ranges.
  const dischargeAbsolute = soldier.dischargeYear * 12 + soldier.dischargeMonth;
  const windowStart = dischargeAbsolute + 1;
  const windowEnd = dischargeAbsolute + rules.entitlementMonths;
  const yearStart = input.taxYear * 12 + 1;
  const yearEnd = input.taxYear * 12 + 12;
  const months = Math.max(0, Math.min(windowEnd, yearEnd) - Math.max(windowStart, yearStart) + 1);
  if (months === 0) return computed(0, []);

  const fullService = soldier.serviceMonths >= rules.fullServiceMonths[input.sex];
  const perMonth = fullService ? rules.twelfthsPerMonth.fullService : rules.twelfthsPerMonth.shortService;
  return computed(months * perMonth, [
    {
      key: "creditPoints.dischargedSoldier",
      label: "זיכוי חייל משוחרר",
      detail: `${months} חודשים מזכים × ${perMonth}/12 נקודה`,
      amount: null,
    },
  ]);
}

/** Section 40B: one point in the tax year the taxpayer turns 16 or 17. */
function youthPoints(input: CreditPointInput, pack: YearPack): RuleResult<number> {
  const rules = pack.creditPoints.youth;
  if (input.birthYear === null) return computed(0, []);
  if (rules.status !== "verified" || rules.points === undefined || rules.fromAge === undefined || rules.toAge === undefined) {
    return blocked("ruleUnverified", ["creditPoints.youth"], rules.note);
  }
  const age = input.taxYear - input.birthYear;
  return computed(age >= rules.fromAge && age <= rules.toAge ? rules.points : 0, []);
}

/** Full credit point calculation for one person in one tax year. */
export function creditPointsFor(input: CreditPointInput, pack: YearPack): RuleResult<CreditPointBreakdown> {
  if (input.taxYear !== pack.taxYear) {
    return blocked("yearNotSupported", ["taxYear"], `חבילת הכללים היא לשנת ${pack.taxYear}`);
  }

  // The settlement benefit is a credit against the tax, not a credit point, so
  // it is computed in the estimate and not here.
  const trace: TraceStep[] = [];
  let points = 0;

  const parts: readonly [string, string, RuleResult<number>][] = [
    ["resident", "תושב ונסיעה לעבודה", residentPoints(input, pack)],
    ["children", "ילדים", childrenPoints(input, pack)],
    ["newImmigrant", "עולה חדש", newImmigrantPoints(input, pack)],
    ["degree", "סיום לימודים", degreePoints(input, pack)],
    ["youth", "נקודת זיכוי לנער", youthPoints(input, pack)],
  ];

  for (const [key, label, result] of parts) {
    if (isBlocked(result)) return result;
    if (result.value !== 0) {
      points += result.value;
      trace.push({ key: `creditPoints.${key}`, label, detail: `${result.value} נקודות`, amount: null });
    }
  }

  if (input.singleParentHousehold && !input.sharesHouseholdWithAnother) {
    const p = pack.creditPoints.singleParent.points;
    points += p;
    trace.push({ key: "creditPoints.singleParent", label: "משפחה חד הורית", detail: `${p} נקודות`, amount: null });
  }
  if (input.maintainsChildrenNotInCustody > 0) {
    const p = pack.creditPoints.childrenMaintenance.points * input.maintainsChildrenNotInCustody;
    points += p;
    trace.push({
      key: "creditPoints.childrenMaintenance",
      label: "השתתפות בכלכלת ילדים",
      detail: `${input.maintainsChildrenNotInCustody} × ${pack.creditPoints.childrenMaintenance.points}`,
      amount: null,
    });
  }
  if (input.paysAlimonyAndRemarried) {
    const p = pack.creditPoints.alimony.points;
    points += p;
    trace.push({ key: "creditPoints.alimony", label: "דמי מזונות לבן זוג לשעבר", detail: `${p} נקודות`, amount: null });
  }

  // The soldier credit is counted in twelfths from the start, because a sixth
  // of a point per month has no exact representation as a decimal number of
  // points and must never be rounded on the way in.
  const soldier = dischargedSoldierTwelfths(input, pack);
  if (isBlocked(soldier)) return soldier;

  let twelfths: number;
  try {
    twelfths = pointsToTwelfths(points) + soldier.value;
  } catch {
    return blocked("ruleUnverified", ["creditPoints"], `סך נקודות הזיכוי ${points} אינו נופל על שתים-עשרה-ית`);
  }
  trace.push(...soldier.trace);
  return computed({ twelfths, points: twelfths / 12 }, trace);
}
