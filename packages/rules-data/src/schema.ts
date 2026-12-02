/**
 * Schema for a year rule pack (data/tax/<year>/rules.json).
 *
 * This package holds JSON and schema only. No logic (spec 2.2).
 * Money in the files is agorot as a JSON number; the schema converts it to
 * Agorot (bigint) on the way in so nothing downstream sees a plain number.
 */
import { z } from "zod";
import { agorot, bps, type Agorot, type Bps } from "@tax/core-model";

/** Agorot as written in the pack files: an integer number of agorot. */
const zPackAgorot = z
  .number()
  .int()
  .transform((n): Agorot => agorot(n));

const zPackBps = z
  .number()
  .int()
  .min(0)
  .max(10000)
  .transform((n): Bps => bps(n));

const zNullableAgorot = z.union([zPackAgorot, z.null()]);

const zBracket = z.object({
  /** Top of the bracket in agorot, or null for the open-ended top bracket. */
  through: zNullableAgorot,
  bps: zPackBps,
});
export type Bracket = z.infer<typeof zBracket>;

/**
 * Credit points for children, keyed by an age band as printed on the form.
 * Bands differ by year, so the keys are open and resolved by `resolveChildBand`.
 */
const zChildBands = z.record(z.string(), z.number());

const zChildrenTable = z.object({
  /** Married woman, or an unmarried parent the child is in the custody of. */
  column1: zChildBands,
  /** Married man, or an unmarried parent the child is not in the custody of. */
  column2: zChildBands,
});
export type ChildrenTable = z.infer<typeof zChildrenTable>;

const zSimplePoints = z.object({
  points: z.number(),
  condition: z.string().optional(),
  lawRef: z.string().optional(),
  code: z.string().optional(),
  mutuallyExclusiveWith: z.string().optional(),
  incomeCeilingNote: z.string().optional(),
});

const zImmigrantSegment = z.object({
  pointsPerMonth: z.number(),
  months: z.number().int().min(1),
});

const zNewImmigrant = z.object({
  arrivedUpTo20211231: z.array(zImmigrantSegment),
  arrivedFrom20220101: z.array(zImmigrantSegment),
  /** Arrivals from this year on follow the longer schedule. */
  scheduleSplitYear: z.number().int(),
  arrivedFrom20220101Status: z.enum(["verified", "partial", "unverified"]),
  arrivedFrom20220101Note: z.string().optional(),
  lawRef: z.string().optional(),
  codes: z.string().optional(),
  excludableMonthsNote: z.string().optional(),
});

const zDegreeEntitlement = z.object({
  points: z.number().optional(),
  pointsPerYear: z.number().optional(),
  years: z.number().int().optional(),
  yearsEqualToStudyYears: z.boolean().optional(),
  maxYears: z.number().int().optional(),
  note: z.string().optional(),
});

const zDegree = z.object({
  finishedBetween20140101And20221231: z.object({
    regime: z.literal("temporaryOrder"),
    bachelor: zDegreeEntitlement,
    master: zDegreeEntitlement,
    doctorMedicine: z.array(zDegreeEntitlement),
    note: z.string().optional(),
  }),
  finishedFrom20230101: z.object({
    regime: z.literal("originalSections"),
    bachelor: zDegreeEntitlement,
    master: zDegreeEntitlement,
    doctorMedicineOrDentistry: z.array(zDegreeEntitlement),
    directTrackDoctorate: zDegreeEntitlement,
    vocationalCertificate: zDegreeEntitlement,
  }),
  regimeBoundaries: z.object({
    temporaryOrderFromYear: z.number().int(),
    temporaryOrderToYear: z.number().int(),
    note: z.string().optional(),
  }),
  internshipDeferral: z.string().optional(),
  lawRef: z.string().optional(),
  codes: z.string().optional(),
  form119Codes: z.record(z.string(), z.string()),
  startsFrom: z.string().optional(),
});
export type DegreeRules = z.infer<typeof zDegree>;

const zCreditRate = z.object({
  bps: zPackBps,
  min: zNullableAgorot.optional(),
  max: zNullableAgorot.optional(),
  incomeShareCapBps: zPackBps.optional(),
  maxCredit: zNullableAgorot.optional(),
  incomeCeiling: zNullableAgorot.optional(),
  note: z.string().optional(),
  lawRef: z.string().optional(),
  codes: z.string().optional(),
});
export type CreditRate = z.infer<typeof zCreditRate>;

export const zYearPack = z.object({
  schemaVersion: z.literal(2),
  taxYear: z.number().int().min(2015).max(2035),
  unit: z.literal("agorot"),
  rateUnit: z.literal("bps"),
  status: z.enum(["verified", "unverified"]),
  verifiedOn: z.string(),

  creditPoint: z.object({ annual: zPackAgorot, lawRef: z.string().optional() }),

  brackets: z.object({
    personalExertion: z.array(zBracket).min(2),
    nonPersonalExertion: z.array(zBracket).min(2),
    nonPersonalExertionNote: z.string().optional(),
  }),

  surtax: z.object({
    threshold: zPackAgorot,
    bps: zPackBps,
    lawRef: z.string().optional(),
    capitalSourcesExtraBps: zPackBps,
    capitalSourcesNote: z.string().nullable().optional(),
  }),

  creditPoints: z.object({
    resident: z.object({
      male: z.number(),
      female: z.number(),
      breakdown: z.string().optional(),
      lawRef: z.string().optional(),
    }),
    children: zChildrenTable,
    childrenNotes: z.array(z.string()).optional(),
    singleParent: zSimplePoints,
    childrenMaintenance: zSimplePoints,
    alimony: zSimplePoints,
    disabledChild: zSimplePoints,
    newImmigrant: zNewImmigrant,
    degree: zDegree,
    dischargedSoldier: z.object({
      status: z.enum(["verified", "partial", "unverified"]),
      note: z.string().optional(),
      codes: z.string().optional(),
      /** Length of the entitlement window, counted from the month AFTER discharge. */
      entitlementMonths: z.number().int().positive().optional(),
      /** Full months of regular service that earn the higher rate, by sex. */
      fullServiceMonths: z.object({ male: z.number().int(), female: z.number().int() }).optional(),
      /** Credit points per entitled month, in twelfths of a point. */
      twelfthsPerMonth: z.object({ fullService: z.number().int(), shortService: z.number().int() }).optional(),
      /** Below this, the discharge does not qualify at all. */
      minimumServiceMonths: z.number().int().optional(),
    }),
    /**
     * Section 40B. One full point in the tax year the taxpayer is 16 or 17,
     * which the simulator shows on the same line as the soldier credit.
     */
    youth: z.object({
      status: z.enum(["verified", "partial", "unverified"]),
      points: z.number().optional(),
      fromAge: z.number().int().optional(),
      toAge: z.number().int().optional(),
      note: z.string().optional(),
    }),
    reservist: z.object({
      status: z.string(),
      note: z.string().optional(),
    }),
  }),

  /** Form 1322: capital gain from traded securities. */
  capitalGainsSecurities: z.object({
    status: z.enum(["verified", "partial", "unverified"]),
    lawRef: z.string(),
    form: z.string(),
    rateBuckets: z
      .array(z.object({ bps: z.number().int().positive(), gainCode: z.string(), label: z.string() }))
      .min(1),
    /** The plain real gain from securities, the column the tool collects. */
    realGainBps: z.number().int().positive(),
    offsetOrder: z.array(z.string()).min(1),
    interestOffsetMaxBps: z.number().int().positive(),
    preTwoThousandSixInterestOffsetMaxBps: z.number().int().positive(),
    carriedForwardFromYear: z.number().int(),
    note: z.string(),
    outOfScope: z.string(),
  }),

  /** Sections 125D and 125E: relief on interest from deposits and savings. */
  interestRelief125: z.object({
    status: z.enum(["verified", "partial", "unverified"]),
    lawRef: z.string(),
    codes: z.string(),
    ceiling125dA: z.number().int().positive(),
    lowIncomeDeduction125dB: z.number().int().positive(),
    ageDeductionIndividual125dC1: z.number().int().positive(),
    ageDeductionCouple125dC2: z.number().int().positive(),
    maxExemption125e: z.number().int().positive(),
    /** Born in this year or earlier falls into the age branch. */
    ageBranchBornUpToYear: z.number().int(),
    ageBranchStatus: z.enum(["verified", "partial", "unverified"]),
    /** Section 125E: the share of the unused qualifying-pension ceiling. */
    exemptionRate125eBps: z.number().int().positive(),
    note: z.string(),
  }),

  /** Section 9(7a): the exemption on a grant paid on leaving work. */
  retirementGrant: z.object({
    status: z.enum(["verified", "partial", "unverified"]),
    lawRef: z.string(),
    codes: z.string(),
    /** Share of the last monthly salary that is exempt per year of work. */
    shareOfLastSalaryBps: z.number().int().positive(),
    note: z.string(),
  }),

  /**
   * Section 9(7a)(b): a grant paid on death. Deliberately NOT a computable
   * route here. The form's own explanation of field 258/272 covers retirement
   * grants and pensions only, and the taxable part of a death grant is charged
   * under section 125A at a rate capped at 40%, which is neither the regular
   * ladder nor any rate section D of the form lists. The figures are carried so
   * the user can be told what to expect on form 1301, not to produce a bottom
   * line, which is why the status has a value of its own.
   */
  deathGrant: z.object({
    status: z.literal("outOfForm135"),
    lawRef: z.string(),
    /** Months of the last salary that are exempt per year of work. */
    monthsOfLastSalary: z.number().int().positive(),
    /** The same figure as a share, which is what the arithmetic uses. */
    shareOfLastSalaryBps: z.number().int().positive(),
    /** The cap of section 125A. Surtax may still apply above it. */
    maxRateBps: z.number().int().positive(),
    requiredForm: z.string(),
    note: z.string(),
    alternativeRoutes: z.array(z.string()).nonempty(),
  }),

  /** Section 9A: the exemption on a qualifying pension at retirement age. */
  pensionExemption: z.object({
    status: z.enum(["verified", "partial", "unverified"]),
    lawRef: z.string(),
    codes: z.string(),
    /** Ceiling per month of pension, which is how the law counts a part year. */
    monthlyQualifyingCeiling: z.number().int().positive(),
    exemptionRateBps: z.number().int().positive(),
    retirementAge: z.object({
      male: z.object({ years: z.number().int(), months: z.number().int() }),
      /** Rises with the year of birth; the last row has a null year and catches the rest. */
      female: z.array(
        z.object({
          bornUpToYear: z.number().int().nullable(),
          years: z.number().int(),
          months: z.number().int(),
        }),
      ),
    }),
    note: z.string(),
  }),

  creditRates: z.object({
    donations: zCreditRate,
    lifeInsuranceRisk: zCreditRate,
    survivorsPension: zCreditRate,
    pensionEmployeeMember: zCreditRate,
    commemoration: zCreditRate,
    industrialShifts: zCreditRate,
    /** Section 44: a share of the expense above a floor of taxable income. */
    relativeInInstitution: z.object({
      status: z.enum(["verified", "partial", "unverified"]),
      bps: z.number().int().positive(),
      incomeFloorShareBps: z.number().int().positive(),
      lawRef: z.string(),
      codes: z.string(),
      note: z.string(),
    }),
    /**
     * Section 45A: how much of the life-insurance, survivors'-pension and
     * pension payments earns a credit. The rates live on the three entries
     * above; this holds the shared allowance that limits them.
     */
    insuranceAndPension: z.object({
      status: z.enum(["verified", "partial", "unverified"]),
      lawRef: z.string(),
      codes: z.string(),
      /** Share of eligible income the three buckets share. */
      overallShareBps: z.number().int().positive(),
      /** The share that replaces it once the taxpayer is a favoured member. */
      favouredOverallShareBps: z.number().int().positive(),
      /** Within the overall allowance, what insurance and survivors may take. */
      insuranceShareBps: z.number().int().positive(),
      survivorsShareBps: z.number().int().positive(),
      /** Section 45A(d): no allowance is ever smaller than this. */
      minimumSaving: z.number().int().nonnegative(),
      /** Section 47(a)(7): contributing this much switches the allowance. */
      favouredMemberMinimum: z.number().int().positive(),
      note: z.string(),
    }),
  }),

  /** Ceilings are nullable per year: null means it was not read for that year. */
  ceilings: z.record(z.string(), z.unknown()),

  freezeNote: z.string().optional(),

  settlements: z.object({
    status: z.enum(["notLoaded", "loaded", "inSettlementsFile"]),
    /** How the discount reaches the tax. */
    computation: z.object({
      status: z.enum(["verified", "partial", "unverified"]),
      monthsInYear: z.number().int().positive(),
      incomeScope: z.literal("personalExertion"),
      note: z.string(),
    }),
    tiers: z
      .array(z.object({ bps: zPackBps, incomeCeiling: zPackAgorot }))
      .nullable(),
    localities: z
      .record(z.string(), z.object({ bps: zPackBps, incomeCeiling: zPackAgorot }))
      .nullable(),
    source: z.string(),
    sourceChapter: z.string().optional(),
    parsingNote: z.string().optional(),
    benefitScopeNote: z.string().optional(),
    evacueeNote: z.string().optional(),
  }),

  /** Rule keys that are NOT verified for this year. The engine blocks on these. */
  unverified: z.array(z.string()),

  sources: z.array(z.object({ title: z.string(), url: z.string().optional(), note: z.string().optional() })),
});

export type YearPack = z.infer<typeof zYearPack>;
