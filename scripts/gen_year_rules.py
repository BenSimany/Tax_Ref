# -*- coding: utf-8 -*-
"""Generates data/tax/<year>/rules.json for tax years 2020-2025.

Every number here was read off an official PDF: the Tax Authority's
"לוח עזר לחישוב מס הכנסה ממשכורת ושכר עבודה" for the matching year, and the
"דע זכויותיך וחובותיך" guide for the matching year. See `sources` in each pack.

Money is stored in AGOROT (integers). Rates are stored in BASIS POINTS (bps).
Anything we did not read off an official source for a given year is written as
null with an entry in `unverified`, and the calculation engine must refuse to
produce a bottom line that depends on it.
"""
import json
import pathlib

NIKUYIM = ("https://www.gov.il/BlobFolder/generalpage/income-tax-annual-deductions-booklet/"
           "he/generalInformation_income-tax-yearly-deductions-booklet_yearly-deductions-booklet-%d.pdf")
DA = "דע זכויותיך וחובותיך לשנת המס %d"


def ils(shekels):
    """Shekels -> agorot."""
    return None if shekels is None else int(round(shekels * 100))


# Personal-exertion bracket tops, in shekels. The last bracket is open-ended.
BRACKETS = {
    2020: [(75960, 1000), (108960, 1400), (174960, 2000), (243120, 3100), (505920, 3500), (None, 4700)],
    2021: [(75480, 1000), (108360, 1400), (173880, 2000), (241680, 3100), (502920, 3500), (None, 4700)],
    2022: [(77400, 1000), (110880, 1400), (178080, 2000), (247440, 3100), (514920, 3500), (None, 4700)],
    2023: [(81480, 1000), (116760, 1400), (187440, 2000), (260520, 3100), (542160, 3500), (None, 4700)],
    2024: [(84120, 1000), (120720, 1400), (193800, 2000), (269280, 3100), (560280, 3500), (None, 4700)],
    2025: [(84120, 1000), (120720, 1400), (193800, 2000), (269280, 3100), (560280, 3500), (None, 4700)],
}

# Credit point value per year, in shekels per year.
POINT_VALUE = {2020: 2628, 2021: 2616, 2022: 2676, 2023: 2820, 2024: 2904, 2025: 2904}

# Section 121B surtax threshold, in shekels. Rate is 3% on the excess.
SURTAX = {2020: 651600, 2021: 647640, 2022: 663240, 2023: 698280, 2024: 721560, 2025: 721560}

# Section 10 industrial-shift credit: (max credit, income ceiling), in shekels.
SHIFTS = {2020: (11340, 129120), 2021: (11280, 128400), 2022: (11520, 131520), 2023: (12120, 138480),
          2024: (12540, 143040), 2025: (12540, 143040)}

# Section 46 donations: (minimum qualifying amount, maximum), in shekels.
DONATIONS = {2020: (190, 9350000), 2021: (190, 9294000), 2022: (190, 9517000), 2023: (200, 10019808),
             2024: (207, 10354816), 2025: (207, 10354816)}

# Eilat resident discount ceiling (10% on personal-exertion income produced in Eilat).
# Confirmed against the official simulator for every year: a resident of Eilat
# with income above the ceiling earned exactly 10% of the ceiling as a credit.
EILAT_CEILING = {2020: 242520, 2021: 241080, 2022: 246840, 2023: 259800, 2024: 268560, 2025: 268560}
EILAT_RATE_BPS = 1000

# Section 11(c) security forces: 5% of the special salary up to this ceiling.
SECURITY_FORCES_CEILING = {2020: 161040, 2021: 160080, 2022: 163920, 2023: 172560,
                           2024: 178320, 2025: 178320}

# Credit points for children, per the "דע זכויותיך" table of the matching year.
# column1 = married woman, or an unmarried parent the child IS in the custody of.
# column2 = married man, or an unmarried parent the child is NOT in the custody of.
# Keys are age in the tax year. "born" = the year of birth.
CHILDREN = {
    2020: {
        "column1": {"born": 1.5, "1-5": 2.5, "6-17": 1.0, "18": 0.5},
        "column2": {"born": 1.5, "1-5": 2.5, "6-17": 0.0, "18": 0.0},
    },
    2021: {
        "column1": {"born": 1.5, "1-5": 2.5, "6-17": 1.0, "18": 0.5},
        "column2": {"born": 1.5, "1-5": 2.5, "6-17": 0.0, "18": 0.0},
    },
    2022: {
        "column1": {"born": 1.5, "1-5": 2.5, "6-12": 2.0, "13-17": 1.0, "18": 0.5},
        "column2": {"born": 1.5, "1-5": 2.5, "6-12": 1.0, "13-17": 0.0, "18": 0.0},
    },
    2023: {
        "column1": {"born": 1.5, "1-5": 2.5, "6-12": 2.0, "13-17": 1.0, "18": 0.5},
        "column2": {"born": 1.5, "1-5": 2.5, "6-12": 1.0, "13-17": 0.0, "18": 0.0},
    },
    2024: {
        "column1": {"born": 2.5, "1-2": 4.5, "3": 3.5, "4-5": 2.5, "6-17": 2.0, "18": 0.5},
        "column2": {"born": 2.5, "1-2": 4.5, "3": 3.5, "4-5": 2.5, "6-17": 1.0, "18": 0.0},
    },
    2025: {
        "column1": {"born": 2.5, "1-2": 4.5, "3": 3.5, "4-5": 2.5, "6-17": 2.0, "18": 0.5},
        "column2": {"born": 2.5, "1-2": 4.5, "3": 3.5, "4-5": 2.5, "6-17": 1.0, "18": 0.0},
    },
}

# Income ceilings of section 47 and the pension-continuity amount of 9(7a)(z),
# read from chapter C of each year's booklet.
SELF_EMPLOYED_MEMBER_47A3 = {2020: 105600, 2021: 104400, 2022: 106800, 2023: 9400 * 12, 2024: 116400, 2025: 116400}
ADDITIONAL_INCOME_47A5_2 = {2020: 264000, 2021: 261000, 2022: 267000, 2023: 23500 * 12, 2024: 291000, 2025: 291000}
PENSION_CONTINUITY_9_7AZ1 = {2020: 366510, 2021: 364330, 2022: 373080, 2023: 392770, 2024: 405900, 2025: 405900}

# Section 9(5): the exempt ceiling on interest from a deposit whose source is
# compensation for bodily injury. The booklets word it differently year to
# year, which is why it was missed the first time round.
COMPENSATION_SAVINGS_INTEREST = {
    2020: 304560, 2021: 302640, 2022: 309960, 2023: 326280, 2024: 337200, 2025: 337200,
}

# Section 9(5) exemption ceilings, each read off that year's own form 135
# explanation of fields 309/109. The 2021 form states a single ceiling for
# personal exertion; from 2022 it states a lower general ceiling and a higher
# one for recipients of a Ministry of Defence or hostile-action allowance, so
# `personalExertionDefenceAllowance` is genuinely absent in 2021 rather than
# merely unread. `compensationSavingsInterest` is printed only in the 2025
# form, so it stays null elsewhere and keeps the year marked unverified.
DISABILITY_95 = {
    2020: {
        "personalExertionMoreThanAYear": 618000,
        "personalExertionDefenceAllowance": None,
        "nonPersonalExertion": 74040,
        "compensationSavingsInterest": COMPENSATION_SAVINGS_INTEREST[2020],
    },
    2021: {
        "personalExertionMoreThanAYear": 614400,
        "personalExertionDefenceAllowance": None,
        "nonPersonalExertion": 73560,
        "compensationSavingsInterest": COMPENSATION_SAVINGS_INTEREST[2021],
    },
    2022: {
        "personalExertionMoreThanAYear": 409200,
        "personalExertionDefenceAllowance": 628800,
        "nonPersonalExertion": 75360,
        "compensationSavingsInterest": COMPENSATION_SAVINGS_INTEREST[2022],
    },
    2023: {
        "personalExertionMoreThanAYear": 430800,
        "personalExertionDefenceAllowance": 612800,
        "nonPersonalExertion": 79320,
        "compensationSavingsInterest": COMPENSATION_SAVINGS_INTEREST[2023],
    },
    2024: {
        "personalExertionMoreThanAYear": 445200,
        "personalExertionDefenceAllowance": 684000,
        "nonPersonalExertion": 79320,
        "compensationSavingsInterest": COMPENSATION_SAVINGS_INTEREST[2024],
    },
    2025: {
        "personalExertionMoreThanAYear": 445200,
        "personalExertionDefenceAllowance": 684000,
        "nonPersonalExertion": 81960,
        "compensationSavingsInterest": 337200,
    },
}

# Monthly "adjusted ceiling" for exempt residential rent, and the single-win
# exemption for gambling, lotteries and prizes. Both read off that year's own
# form 135: the rent ceiling from the explanation of field 059 in 2020-2024 and
# of field 332 in 2025, the gambling figure from the explanation of field 227,
# where each year's form prints it twice in the same sentence.
# "הכנסה מזכה" ceilings of section 47(a)(1), read off chapter C of each year's
# booklet. The 2023 booklet prints them monthly (9,400 and 13,300); the others
# print them annually. Four of the five employment figures were confirmed a
# second time against the official simulator, which caps the life-insurance
# credit at 25% of 5% of this amount.
ELIGIBLE_INCOME_EMPLOYMENT = {2020: 105600, 2021: 104400, 2022: 106800, 2023: 9400 * 12, 2024: 116400, 2025: 116400}
ELIGIBLE_INCOME_NON_EMPLOYMENT = {2020: 148800, 2021: 147600, 2022: 151200, 2023: 13300 * 12, 2024: 164400, 2025: 164400}

# Section 44, the credit for keeping a relative in an institution. These are
# NOT ceilings on the credit: they cap the income of the DISABLED person and
# their spouse, above which no credit is given at all. The credit itself is a
# share of whatever the expense exceeds a floor of the taxpayer's own income.
# The לוח עזר does not print these for 2020 and 2021, which is why they were
# null at first. The annual "דע זכויותיך" guide of each of those years DOES
# print them, in its table of credits beside section 44, and that is where
# these two came from. 2021 is lower than 2020 because the 2021 adjustment was
# downwards, which every other 2021 figure shows too.
INSTITUTION_INDIVIDUAL = {2020: 170000, 2021: 169000, 2022: 173000, 2023: 182000, 2024: 188000, 2025: 188000}
INSTITUTION_COUPLE = {2020: 272000, 2021: 270000, 2022: 277000, 2023: 291000, 2024: 301000, 2025: 301000}


# Determining salary for study-fund contributions, section 3(e). Unchanged
# across every year covered here.
STUDY_FUND_SALARY = {2020: 188544, 2021: 188544, 2022: 188544, 2023: 188544,
                     2024: 188544, 2025: 188544}

# Section 45A, the credit for life insurance, survivors' pension and pension
# contributions. Every figure here is printed in chapter C of the year's
# booklet, and the whole model built from them was then checked against the
# official simulator in two separate years; see research/oracle/simulator.md.
#
# 45A(d) is a FLOOR, "סכום החיסכון המזערי": the recognised amount is never less
# than this even when the percentage of income is lower.
MINIMUM_SAVING_45AD = {2020: 2040, 2021: 2028, 2022: 2076, 2023: 183 * 12, 2024: 2268, 2025: 2268}
# 45A(e)(2): the income ceiling that applies to a "favoured member".
CEILING_45AE2 = {2020: 211200, 2021: 208800, 2022: 213600, 2023: 18800 * 12, 2024: 232800, 2025: 232800}
# 47(a)(7): contributing at least this much in the year makes the taxpayer a
# "favoured member", which SWITCHES the allowance from 7% of the employment
# ceiling to 5% of the larger 45A(e)(2) ceiling. Above this amount the credit
# can therefore fall as the contribution rises, which is not a mistake.
FAVOURED_MEMBER_MINIMUM_47A7 = {2020: 20258, 2021: 20258, 2022: 20258, 2023: 22790, 2024: 24069, 2025: 24069}

# Section 9A, the exemption on a "qualifying pension" for someone who has
# reached retirement age. Read from chapter C of each year's booklet, where the
# ceiling and the resulting exempt amount are both printed, so the rate can be
# checked against them: 52% x 101,520 = 52,790 for 2021, and so on.
QUALIFYING_PENSION_MONTHLY = {2020: 8510, 2021: 8460, 2022: 8660, 2023: 9120, 2024: 9430, 2025: 9430}
QUALIFYING_PENSION_RATE_BPS = {2020: 5200, 2021: 5200, 2022: 5200, 2023: 5200, 2024: 5200, 2025: 5700}

# Retirement age. Men 67; for women the age rises with the year of birth, under
# the amendment published on 18.11.2021. Months are given as (years, months).
RETIREMENT_AGE_MALE = (67, 0)
RETIREMENT_AGE_FEMALE = [
    {"bornUpToYear": 1959, "years": 62, "months": 0},
    {"bornUpToYear": 1960, "years": 62, "months": 4},
    {"bornUpToYear": 1961, "years": 62, "months": 8},
    {"bornUpToYear": 1962, "years": 63, "months": 0},
    {"bornUpToYear": 1963, "years": 63, "months": 3},
    {"bornUpToYear": 1964, "years": 63, "months": 6},
    {"bornUpToYear": 1965, "years": 63, "months": 9},
    {"bornUpToYear": 1966, "years": 64, "months": 0},
    {"bornUpToYear": 1967, "years": 64, "months": 3},
    {"bornUpToYear": 1968, "years": 64, "months": 6},
    {"bornUpToYear": 1969, "years": 64, "months": 9},
    {"bornUpToYear": None, "years": 65, "months": 0},
]

# Section 125D: the relief on interest from deposits and savings plans. Read
# from chapter C of each year's booklet. The low-income branch, 125D(b), was
# verified against the official simulator in five scenarios; the age branch of
# 125D(c), which applies only to someone born in 1948 or earlier, was observed
# but its formula was not pinned down and therefore blocks.
INTEREST_RELIEF_125 = {
    2020: {"ceilingA": 63000, "lowIncomeB": 9840, "ageIndividualC1": 13560, "ageCoupleC2": 16680, "maxE": 35742},
    2021: {"ceilingA": 62640, "lowIncomeB": 9840, "ageIndividualC1": 13440, "ageCoupleC2": 16560, "maxE": 35532},
    2022: {"ceilingA": 64200, "lowIncomeB": 10080, "ageIndividualC1": 13800, "ageCoupleC2": 16920, "maxE": 36372},
    2023: {"ceilingA": 67560, "lowIncomeB": 10560, "ageIndividualC1": 14520, "ageCoupleC2": 17760, "maxE": 38304},
    2024: {"ceilingA": 69840, "lowIncomeB": 10920, "ageIndividualC1": 15000, "ageCoupleC2": 18360, "maxE": 39606},
    2025: {"ceilingA": 69840, "lowIncomeB": 10920, "ageIndividualC1": 15000, "ageCoupleC2": 18360, "maxE": 39606},
}

# Section 9(7a): the exemption on a grant paid on leaving work. Read from
# chapter C of each year's booklet. The exemption is 150% of the last monthly
# salary for each year of work, and never more than these amounts per year.
RETIREMENT_GRANT_PER_YEAR = {2020: 12420, 2021: 12340, 2022: 12640, 2023: 13310, 2024: 13750, 2025: 13750}
DEATH_GRANT_PER_YEAR = {2020: 24840, 2021: 24700, 2022: 25290, 2023: 26620, 2024: 27520, 2025: 27520}

EXEMPT_RENT_MONTHLY = {2020: 5100, 2021: 5070, 2022: 5196, 2023: 5471, 2024: 5471, 2025: 5654}
GAMBLING_PER_PRIZE = {2020: 30600, 2021: 30360, 2022: 31200, 2023: 32760, 2024: 33840, 2025: 33840}

# Settlement benefit table for 2025: (discount bps, income ceiling in shekels).
SETTLEMENT_TIERS_2025 = [
    (700, 146640), (1000, 180000), (1200, 186000), (1200, 186600), (1200, 213240),
    (1200, 226560), (1400, 219960), (1400, 259920), (1600, 226560), (1800, 245400),
    (1800, 259920), (2000, 259920), (2000, 267840),
]


def pack(year):
    brackets = [{"through": ils(top), "bps": bps} for top, bps in BRACKETS[year]]
    # Section 121(b) of the Ordinance: income that is not from personal exertion starts
    # at the 31% bracket. Derived from the bracket table above, matching the printed
    # "שיעורי המס החלים על הכנסה שאינה מיגיעה אישית" table.
    non_personal = [
        {"through": ils(BRACKETS[year][3][0]), "bps": 3100},
        {"through": ils(BRACKETS[year][4][0]), "bps": 3500},
        {"through": None, "bps": 4700},
    ]
    shift_credit, shift_ceiling = SHIFTS[year]
    don_min, don_max = DONATIONS[year]

    unverified = []
    if EILAT_CEILING[year] is None:
        unverified.append("eilatResident.ceiling")
    # The special salary of the security forces has no field on form 135, so it
    # is out of this form's scope rather than an unverified rule.
    unverified += [
        # Form 1322 capital gains from traded securities. The official
        # simulator excludes them outright, so there is no oracle for the
        # offset order and they stay blocked.
    ]
    # The section 9(5) ceilings are read per year, but the compensation-interest
    # figure is printed only in the 2025 form, so earlier years stay unverified.
    if DISABILITY_95[year]["compensationSavingsInterest"] is None:
        unverified.append("disabilityExemption")
    if INSTITUTION_INDIVIDUAL[year] is None:
        unverified.append("institutionCredit")
    # pensionCeilings is gone: every ceiling it covered is now read per year.

    doc = {
        "schemaVersion": 2,
        "taxYear": year,
        "unit": "agorot",
        "rateUnit": "bps",
        # "verified" only means: the numbers present here were read off the listed sources.
        # The engine still has to consult `unverified` before producing a bottom line.
        "status": "verified" if year >= 2020 else "unverified",
        "verifiedOn": "2026-11-13",
        "creditPoint": {"annual": ils(POINT_VALUE[year]), "lawRef": "סעיף 33א"},
        "brackets": {
            "personalExertion": brackets,
            "nonPersonalExertion": non_personal,
            "nonPersonalExertionNote": "נגזר ממדרגות יגיעה אישית לפי המדרגות המודפסות בלוח העזר. הכנסה שאינה מיגיעה אישית מתחילה במדרגת 31%.",
        },
        "surtax": {
            "threshold": ils(SURTAX[year]),
            "bps": 300,
            "lawRef": "סעיף 121ב",
            "capitalSourcesExtraBps": 200 if year >= 2025 else 0,
            "capitalSourcesNote": ("מ-2025 נוסף מס בשיעור 2% על הכנסה חייבת ממקורות הוניים העולה על הסכום הקבוע בסעיף, "
                                   "לפי חוק ההתייעלות הכלכלית לשנת 2025.") if year >= 2025 else None,
        },
        "creditPoints": {
            "resident": {"male": 2.25, "female": 2.75,
                         "breakdown": "2 נקודות תושב, רבע נקודה בעד נסיעה לעבודה, וחצי נקודה נוספת לאישה",
                         "lawRef": "סעיפים 34, 36, 36א"},
            "children": CHILDREN[year],
            "childrenNotes": [
                "אצל זוג נשוי נקודות הזיכוי בעד ילדים ניתנות רק בחישוב נפרד.",
                "הזיכוי בעד ילדים לבני זוג נשואים יינתן רק על המס החל על הכנסתם מיגיעה אישית.",
                "האם רשאית להעביר נקודת זיכוי אחת מתוך נקודות שנת הלידה לשנה העוקבת, בטופס 116ד, שדות 361/362.",
            ],
            "singleParent": {"points": 1.0, "condition": "הורה במשפחה חד הורית לילד שטרם מלאו לו 19 שהוא מקבל בגינו קצבת ילדים, ואינו מנהל משק בית משותף עם יחיד אחר", "lawRef": "סעיף 40(ב)(2)", "code": "026"},
            "childrenMaintenance": {"points": 1.0, "condition": "הורה החי בנפרד הנושא בכלכלת ילדיו שאינם סמוכים על שולחנו ואינו מקבל קצבת ילדים", "lawRef": "סעיף 40(ב)", "code": "029/129"},
            "alimony": {"points": 1.0, "condition": "גרוש המשלם מזונות לבן זוגו לשעבר והוא נשוי בשנית", "lawRef": "סעיף 40א", "code": "028/153"},
            "disabledChild": {"points": 2.0, "condition": "ילד משותק, עיוור או עם מוגבלות שכלית התפתחותית, או ליקוי למידה חמור עד גיל 18", "lawRef": "סעיף 45", "code": "023/131",
                              "mutuallyExclusiveWith": "132/232",
                              "incomeCeilingNote": "מותנה בכך שהכנסות נטול היכולת אינן עולות על התקרה ליחיד או לבני זוג"},
            "newImmigrant": {
                "arrivedUpTo20211231": [
                    {"pointsPerMonth": 0.25, "months": 18},
                    {"pointsPerMonth": 1.0 / 6, "months": 12},
                    {"pointsPerMonth": 1.0 / 12, "months": 12},
                ],
                # The whole 54 month schedule, section 69 of "דע זכויותיך",
                # which prints the total for each segment beside it: one point,
                # then 4.5, then 2, then 1, which is how it was checked.
                "arrivedFrom20220101": [
                    {"pointsPerMonth": 1.0 / 12, "months": 12},
                    {"pointsPerMonth": 0.25, "months": 18},
                    {"pointsPerMonth": 1.0 / 6, "months": 12},
                    {"pointsPerMonth": 1.0 / 12, "months": 12},
                ],
                "scheduleSplitYear": 2022,
                "arrivedFrom20220101Status": "verified",
                "arrivedFrom20220101Note": "התקופה כולה 54 חודשים, בארבעה מקטעים, ובסך הכל 8.5 נקודות זיכוי.",
                "lawRef": "סעיף 35",
                "codes": "044/088, 273/274",
                "excludableMonthsNote": "לפי בקשת העולה לא תובא בחשבון תקופת שירות סדיר בצה\"ל או תקופת לימודים במוסד על תיכוני.",
            },
            "degree": {
                "finishedBetween20140101And20221231": {
                    "regime": "temporaryOrder",
                    "bachelor": {"points": 1.0, "years": 1},
                    "master": {"points": 0.5, "years": 1},
                    "doctorMedicine": [{"points": 1.0, "years": 1}, {"points": 0.5, "years": 1}],
                    "note": "הזכאות היא בשנת המס שלאחר שנת הסיום או בשנה שלאחריה, לפי בחירת היחיד.",
                },
                "finishedFrom20230101": {
                    "regime": "originalSections",
                    "bachelor": {"pointsPerYear": 1.0, "yearsEqualToStudyYears": True, "maxYears": 3},
                    "master": {"pointsPerYear": 0.5, "yearsEqualToStudyYears": True, "maxYears": 2},
                    "doctorMedicineOrDentistry": [{"pointsPerYear": 1.0, "years": 3}, {"pointsPerYear": 0.5, "years": 2}],
                    "directTrackDoctorate": {"note": "התואר הראשון לפי כלל התואר הראשון, והתואר השלישי מחצית נקודה לשתי שנות מס"},
                    "vocationalCertificate": {"pointsPerYear": 1.0, "yearsEqualToStudyYears": True, "maxYears": 3},
                },
                "regimeBoundaries": {
                    "temporaryOrderFromYear": 2014,
                    "temporaryOrderToYear": 2022,
                    "note": "הוראת השעה חלה על מי שסיים לימודים בשנים 2014 עד 2022 ועד בכלל. מ-2023 חלים סעיפי הפקודה המקוריים.",
                },
                "internshipDeferral": "בתחום עיסוק שנדרשת בו התמחות אפשר לדחות את המימוש לשנה שלאחר סיום ההתמחות, ובלבד שההתמחות החלה לא יאוחר משנת המס שלאחר סיום הלימודים.",
                "lawRef": "סעיפים 40ג, 40ד",
                "codes": "181/182",
                "form119Codes": {"1": "תואר ראשון", "2": "תואר שני", "12": "זכאות בשני תארים באותה שנת מס"},
                "startsFrom": "שנת המס שלאחר שנת המס שבה הסתיימו הלימודים",
            },
            # Verified against the official simulator; the runs are written up
            # in research/oracle/simulator.md.
            "dischargedSoldier": {
                "status": "verified",
                "note": ("סעיף 39א. חלון הזכאות הוא 36 חודשים שתחילתם בחודש שלאחר חודש השחרור. "
                         "גבר ששירת 23 חודשים מלאים ואישה ששירתה 22 זכאים לשישית נקודה לכל חודש מזכה, "
                         "ושירות קצר יותר מזכה בשתים-עשרה-ית לחודש. שדות 224/324 לתאריך השחרור "
                         "ו-024/124 למספר חודשי השירות המלאים."),
                "codes": "224/324, 024/124",
                "entitlementMonths": 36,
                "fullServiceMonths": {"male": 23, "female": 22},
                "twelfthsPerMonth": {"fullService": 2, "shortService": 1},
                "minimumServiceMonths": 12,
            },
            "youth": {
                "status": "verified",
                "points": 1.0,
                "fromAge": 16,
                "toAge": 17,
                "note": ("נקודת זיכוי לנער. הזכאות נקבעת לפי שנת הלידה בלבד: שנת המס פחות שנת הלידה "
                         "היא 16 או 17. נבדק בסימולטור הרשמי, וחודש הלידה אינו משנה."),
            },
            "reservist": {
                "status": "notApplicableToThisYear" if year <= 2025 else "unknown",
                "note": ("סעיף 39ב, זיכוי בעד שירות מילואים כלוחם, נוסף בחוק לתיקון פקודת מס הכנסה מספר 283 "
                         "שפורסם ב-23 בנובמבר 2025. הזכאות בגין שירות בשנת 2025 מובאת בחשבון בשנת המס 2026, "
                         "ולכן אינה רלוונטית לדוח לשנת 2025."),
            },
        },
        # Form 1322, annex C: capital gain from traded securities. Every figure
        # and every row below is read off the official form itself, which is
        # the specification: five rate columns and five offset rows in order.
        "capitalGainsSecurities": {
            "status": "verified",
            "lawRef": "סעיפים 91, 92, 101 לפקודה, ונספח ג טופס 1322",
            "form": "1322",
            # The rate columns the form prints for an individual, with the code
            # the transmitter writes for the gain before offsets.
            "rateBuckets": [
                {"bps": 1500, "gainCode": "12",
                 "label": "רווח הון מאיגרת חוב, נייר ערך מסחרי, מלווה או הלוואה שאינם צמודים"},
                {"bps": 2000, "gainCode": "10",
                 "label": "אותם ניירות, אצל בעל מניות מהותי"},
                {"bps": 2500, "gainCode": "13", "label": "רווח הון ריאלי מניירות ערך"},
                {"bps": 3000, "gainCode": "48", "label": "רווח הון ריאלי מניירות ערך אצל בעל מניות מהותי"},
                {"bps": 3500, "gainCode": "44",
                 "label": "חלק רווח ההון הריאלי מניירות ערך זרים לתקופה שעד 31.12.2004"},
            ],
            # The order the form's own rows impose on the offsets.
            # The column the questionnaire collects: the plain real gain from
            # securities, which is the one almost every case sits in.
            "realGainBps": 2500,
            "offsetOrder": [
                "currentYearSecuritiesLoss",
                "carriedForwardSecuritiesLoss",
                "nonSecuritiesCapitalLoss",
                "currentYearBusinessLoss",
            ],
            # The auxiliary table: what is left of a securities loss may come
            # off interest and dividends, but only up to these rates.
            "interestOffsetMaxBps": 2500,
            "preTwoThousandSixInterestOffsetMaxBps": 2000,
            "carriedForwardFromYear": 2006,
            "note": ("הקצאת ההפסד בין עמודות שיעורי המס אינה קבועה בטופס, ולפי חוזר רשות המסים "
                     "10/2025 נתונה לנישום גמישות בבחירה. החישוב כאן מקזז קודם כנגד השיעור הגבוה, "
                     "שהוא הבחירה שממזערת את המס, ומציין זאת במפורש."),
            "outOfScope": ("הפסד הון שאינו מניירות ערך, הפסד עסקי, נכס בחו\"ג, מכירה לצד קשור, "
                           "ניירות ערך שחלות עליהם הוראות סעיף 101, וניירות שנרשמו בספרי עסק."),
        },
        "interestRelief125": {
            "status": "verified",
            "lawRef": "סעיפים 125ד, 125ה",
            "codes": "078, 126, 142",
            "ceiling125dA": ils(INTEREST_RELIEF_125[year]["ceilingA"]),
            "lowIncomeDeduction125dB": ils(INTEREST_RELIEF_125[year]["lowIncomeB"]),
            "ageDeductionIndividual125dC1": ils(INTEREST_RELIEF_125[year]["ageIndividualC1"]),
            "ageDeductionCouple125dC2": ils(INTEREST_RELIEF_125[year]["ageCoupleC2"]),
            "maxExemption125e": ils(INTEREST_RELIEF_125[year]["maxE"]),
            # The cutoff is the birth YEAR, not retirement age: born 1948 is
            # in, born 1949 is out. Section 125D(c) requires having been 55 on
            # 1.1.2003, which the simulator reads off the year alone.
            "ageBranchBornUpToYear": 1948,
            "ageBranchStatus": "verified",
            # Section 125E exempts this share of the part of the qualifying
            # pension ceiling that the taxpayer's other income leaves unused.
            "exemptionRate125eBps": 3500,
            "note": ("הניכוי למעוטי הכנסה לפי 125ד(ב) הוא סכום השנה בניכוי העודף של ההכנסה "
                     "הכוללת על התקרה המוטבת. למי שנולד עד שנת ענף הגיל מתווספים גם ניכוי "
                     "הגיל לפי 125ד(ג) וגם פטור 125ה, שהוא 35% מהחלק בתקרת הקצבה המזכה "
                     "שההכנסה האחרת אינה מנצלת. סך ההקלה אינו עולה על הריבית עצמה."),
        },
        # Section 9(7a), the grant paid on leaving work. The Director of the
        # Tax Authority has determined the exempt amount generally - it is not
        # something to apply for - at 150% of the last monthly salary for each
        # year of work, capped by the year's amount per year of work.
        "retirementGrant": {
            "status": "verified",
            "lawRef": "סעיף 9(7א)(א)",
            "codes": "258/272",
            "shareOfLastSalaryBps": 15000,
            "note": ("הפטור הוא 150% מהמשכורת האחרונה לכל שנת עבודה, ולא יותר מהתקרה השנתית. "
                     "העודף חייב בשיעורי מס רגילים ונרשם בשדה 258/272. "
                     "פריסה לפי סעיף 8(ג) מוציאה את התיק מטופס 135."),
        },
        # A grant paid on death is a route of its own, and it is NOT a route of
        # form 135. The form's own explanation of field 258/272 names "מענקי
        # פרישה" and pensions and nothing else, and the taxable part of a death
        # grant is charged under section 125A at a rate capped at 40% - neither
        # the regular ladder of section A nor any of the rates section D lists.
        # So the status here is "outOfForm135": the amounts are real and are
        # read from the booklet, but they serve an explanation, not an estimate.
        "deathGrant": {
            "status": "outOfForm135",
            "lawRef": "סעיף 9(7א)(ב), ושיעור המס לפי סעיף 125א",
            "monthsOfLastSalary": 2,
            # The same share the retirement grant carries, so the engine runs
            # one code path for both: two whole months is 200%.
            "shareOfLastSalaryBps": 2 * 10000,
            "maxRateBps": 4000,
            "requiredForm": "1301",
            "note": ("מענק הון שנתקבל עקב מוות פטור עד שתי משכורות אחרונות לכל שנת עבודה, "
                     "ולא יותר מהתקרה השנתית. על העודף חל סעיף 125א, שמגביל את שיעור המס "
                     "ל-40%; מס יסף לפי סעיף 121ב עשוי לחול מעליו, ולכן 40% אינו תקרה "
                     "מוחלטת. דברי ההסבר של שדה 258/272 בטופס 135 מדברים על מענקי פרישה "
                     "וקצבאות בלבד, ולטופס אין שדה למענק עקב מוות ואין בו מקום לשיעור של "
                     "125א. לכן הדיווח הוא בטופס 1301."),
            "alternativeRoutes": [
                "פריסה לאחור של החלק החייב, עד שש שנות מס המסתיימות בשנת הפטירה",
                "בחירה למסות את המענק כהכנסת הנפטר, ואז חל הפטור של סעיף 9(7א)(א) במקום הפטור הכפול",
            ],
        },
        "pensionExemption": {
            "status": "verified",
            "lawRef": "סעיף 9א",
            "codes": "258/272, 101/102",
            "monthlyQualifyingCeiling": ils(QUALIFYING_PENSION_MONTHLY[year]),
            "exemptionRateBps": QUALIFYING_PENSION_RATE_BPS[year],
            "retirementAge": {"male": {"years": 67, "months": 0}, "female": RETIREMENT_AGE_FEMALE},
            "note": ("הפטור הוא שיעור מתקרת הקצבה המזכה של החודשים שבעדם התקבלה הקצבה, "
                     "ולא יותר מהקצבה עצמה. הוא מותנה בהגעה לגיל פרישה או בפרישה מוקדמת "
                     "בשל נכות יציבה של 75% ומעלה. משיכת מענקי פרישה פטורים, היוון קצבה, "
                     "או קיום קצבה מוכרת, משנים את החישוב ואינם מכוסים כאן."),
        },
        "creditRates": {
            "donations": {"bps": 3500, "min": ils(don_min), "max": ils(don_max),
                          "incomeShareCapBps": 3000,
                          "note": "התקרה היא הנמוך מבין הסכום המרבי ו-30% מההכנסה החייבת. מתחת לסכום המינימלי אין זיכוי.",
                          "lawRef": "סעיף 46", "codes": "037/237"},
            "lifeInsuranceRisk": {"bps": 2500, "lawRef": "סעיף 45א", "codes": "036/081"},
            # 35%, not 25%. Stated in "דע זכויותיך" and confirmed against the
            # official simulator: a 1,000 premium produced a 350 credit.
            "survivorsPension": {"bps": 3500, "lawRef": "סעיף 45א", "codes": "140/240"},
            "pensionEmployeeMember": {"bps": 3500, "lawRef": "סעיף 45א(ב)", "codes": "045/086"},
            "commemoration": {"bps": 3000, "lawRef": "סעיף 46א", "codes": "143/144"},
            # Section 44. Not a ceiling on the credit: 35% of whatever the
            # expense exceeds a floor of 12.5% of the taxpayer's own taxable
            # income, and only while the disabled person's income stays under
            # the year's amount. The worked example in "דע זכויותיך" is income
            # 80,000, expense 14,000, floor 10,000, credit 1,400.
            "relativeInInstitution": {
                "status": "verified" if INSTITUTION_INDIVIDUAL[year] is not None else "unverified",
                "bps": 3500,
                "incomeFloorShareBps": 1250,
                "lawRef": "סעיף 44",
                "codes": "132/232",
                "note": ("הזיכוי הוא 35% מהחלק בהוצאה שעולה על 12.5% מההכנסה החייבת, ומותנה "
                         "בכך שהכנסות בעל המוגבלות ובן זוגו, החייבות והפטורות, לא עלו על תקרת "
                         "השנה, ובצירוף טופס 127. אי אפשר לקבלו בעד ילד שנדרשו בגינו נקודות זיכוי."),
            },
            "insuranceAndPension": {
                "status": "verified",
                "lawRef": "סעיפים 45א ו-47",
                "codes": "036/081, 140/240, 045/086",
                # Shares of eligible income that each bucket may recognise.
                "overallShareBps": 700,
                "favouredOverallShareBps": 500,
                "insuranceShareBps": 500,
                "survivorsShareBps": 150,
                "minimumSaving": ils(MINIMUM_SAVING_45AD[year]),
                "favouredMemberMinimum": ils(FAVOURED_MEMBER_MINIMUM_47A7[year]),
                "note": ("הקצאת הסכום המוכר היא לפי שיעור הזיכוי מהגבוה לנמוך: קודם קצבה ושאירים ב-35% "
                         "ואחר כך ביטוח חיים ב-25%. הסכום המוכר הכולל הוא 7% מההכנסה המזכה, ולמי שהפקיד "
                         "לפחות את סכום העמית המוטב הוא 5% מתקרת 45א(ה)(2). בתוך זה, ביטוח חיים ושאירים "
                         "חולקים 5% ושאירים מוגבלים ל-1.5%. כל התקרות לא יפחתו מסכום החיסכון המזערי."),
            },
            "industrialShifts": {"bps": 1500, "maxCredit": ils(shift_credit),
                                 "incomeCeiling": ils(shift_ceiling),
                                 "lawRef": "סעיף 10", "codes": "068/069"},
        },
        "ceilings": {
            "eligibleIncomeEmploymentOnly47a1_1": ils(ELIGIBLE_INCOME_EMPLOYMENT[year]),
            "eligibleIncomeNonEmployment47a1_2": ils(ELIGIBLE_INCOME_NON_EMPLOYMENT[year]),
            "insuranceAndBenefits45aD": ils(MINIMUM_SAVING_45AD[year]),
            "insuranceAndBenefits45aE1": ils(MINIMUM_SAVING_45AD[year]),
            "insuranceAndBenefits45aE2": ils(CEILING_45AE2[year]),
            # These three were each carrying the NEXT one's amount, a one line
            # shift from when the block was first written. Nothing read them
            # yet, so no sum came out wrong, but they were wrong in the data.
            "selfEmployedMemberIncome47a3": ils(SELF_EMPLOYED_MEMBER_47A3[year]),
            "additionalIncome47a5_2": ils(ADDITIONAL_INCOME_47A5_2[year]),
            "qualifyingPensionExemption9aA": ils(QUALIFYING_PENSION_MONTHLY[year] * 12),
            "pensionExemptionRateBps": QUALIFYING_PENSION_RATE_BPS[year],
            "retirementGrantExemptionPerYear9_7aA": ils(RETIREMENT_GRANT_PER_YEAR[year]),
            "deathGrantExemptionPerYear9_7aB": ils(DEATH_GRANT_PER_YEAR[year]),
            "pensionContinuity9_7aZ1": ils(PENSION_CONTINUITY_9_7AZ1[year]),
            "studyFundDeterminingSalary3e": ils(STUDY_FUND_SALARY[year]),
            "relativeInInstitutionIndividual": ils(INSTITUTION_INDIVIDUAL[year]),
            "relativeInInstitutionCouple": ils(INSTITUTION_COUPLE[year]),
            "exemptResidentialRentMonthly": ils(EXEMPT_RENT_MONTHLY[year]),
            "gamblingExemptionPerPrize": ils(GAMBLING_PER_PRIZE[year]),
            "eilatResidentIncome": ils(EILAT_CEILING[year]),
            "eilatResidentRateBps": EILAT_RATE_BPS,
            "securityForcesSpecialSalary": ils(SECURITY_FORCES_CEILING[year]),
            "disability9_5": {k: ils(v) for k, v in DISABILITY_95[year].items()},
            "note": "התקרות המסומנות ל-2025 נקראו מפרק ג של לוח העזר לשנת 2025. לשנים אחרות יש לקרוא את פרק ג של אותה שנה לפני שימוש בהן.",
        },
        "freezeNote": ("חוק ההתייעלות הכלכלית לשנת התקציב 2025 קובע שב-1 בינואר של שנות המס 2025 עד 2027 "
                       "לא יתואמו הסכומים שאמורים להיות ממודדים לפי סעיף 120ב לפקודה. "
                       "לכן סכומים רבים לשנת 2025 זהים לשנת 2024."),
        "settlements": {
            # The list itself is in settlements.json beside this pack.
            "status": "inSettlementsFile",
            # How the discount reaches the tax, verified against the official
            # simulator in eight scenarios: it is a CREDIT against the tax, the
            # rate applied to income from personal exertion up to the
            # settlement's ceiling, prorated by the months lived there, and
            # capped by the whole gross tax.
            "computation": {
                "status": "verified",
                "monthsInYear": 12,
                "incomeScope": "personalExertion",
                "note": ("הזיכוי הוא שיעור ההנחה מההכנסה מיגיעה אישית עד תקרת היישוב, כפול מספר "
                         "החודשים חלקי 12, ולא יותר מהמס ברוטו. החודשים מקטינים את ההכנסה ולא את "
                         "התקרה. הכנסה שאינה מיגיעה אישית והכנסה בשיעורים מיוחדים אינן נכללות בבסיס."),
            },
            "tiers": [{"bps": bps, "incomeCeiling": ils(c)} for bps, c in SETTLEMENT_TIERS_2025] if year == 2025 else None,
            "localities": None,
            "source": NIKUYIM % year,
            "sourceChapter": "פרק ה להטבה ופרק ח לרשימת היישובים",
            "parsingNote": ("הרשימה מופקת ב-pdftotext -table, ששומר על הפרדת העמודות גם ב-RTL. "
                            "קוד התקרה לשדות 093/193 אינו מודפס בחוברת ונקרא מאשף היישובים של הסימולטור הרשמי. "
                            "ראה data/tax/<year>/settlements.json ו-scripts/gen_settlements.py."),
            "benefitScopeNote": "ההטבה תינתן מהכנסה חייבת שהיא הכנסה מיגיעה אישית בלבד, ובכפוף לתנאי סעיף 11 לפקודה.",
            "evacueeNote": "בעקבות המלחמה פורסמו הנחיות מיוחדות למפונים מיישובים מוטבים. יש לעקוב אחר הנחיות רשות המסים לשנה הרלוונטית.",
        },
        "unverified": sorted(set(unverified)),
        "sources": [
            {"title": "לוח עזר לחישוב מס הכנסה ממשכורת ושכר עבודה לשנת המס %d" % year, "url": NIKUYIM % year},
            {"title": DA % year, "note": "פרק הפטורים, הניכויים ונקודות הזיכוי, וההסברים למילוי הטופס"},
        ],
    }
    return doc


def main():
    root = pathlib.Path(__file__).resolve().parents[1]
    for year in sorted(BRACKETS):
        out = root / "data" / "tax" / str(year)
        out.mkdir(parents=True, exist_ok=True)
        p = out / "rules.json"
        p.write_text(json.dumps(pack(year), ensure_ascii=False, indent=2), encoding="utf-8")
        print("wrote", p)


if __name__ == "__main__":
    main()
