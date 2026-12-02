# -*- coding: utf-8 -*-
"""Generates data/tax/2025/targets.json.

Logical field keys and the two target configurations. A target map is a data
declaration: the simulator map inherits from the printed-form map so there is
only ever one summation rule (master spec 6.2).

`profile` says what the engine may do with a key:
  simple  - inside the verified salary route, may feed the estimate
  review  - collected and shown for confirmation, never auto-computed
  blocked - its presence blocks the estimate until the rule is verified
"""
import json
import pathlib

# Income that is taxed at its own flat rate rather than on the bracket ladder.
# The rate belongs to the field key, not to the engine: the engine is handed
# (amount, rate) pairs and never sees a form code. Every rate below was read
# off the field's own label on the form and confirmed against the official
# simulator, which added exactly that share to the gross tax.
FIXED_RATE_BPS = {
    "illegalProvidentWithdrawal": 3500,
    "interestSecurities15": 1500,
    "interestSecurities20": 2000,
    "interestSecurities25": 2500,
    "dividendRedeemableShares25": 2500,
    "interestSecurities35": 3500,
    "depositInterest15": 1500,
    "depositInterest20": 2000,
    "depositInterest25": 2500,
    "residentialRent10": 1000,
    "gambling35": 3500,
    "renewableEnergyRent31": 3100,
}

# Interest from deposits and savings plans, which section 125D gives relief on.
DEPOSIT_INTEREST_KEYS = ["depositInterest15", "depositInterest20", "depositInterest25"]

# key, label, scope, kind, aggregation, profile, registered code, partner code, source docs
FIELDS = [
    ("salary", "הכנסה ממשכורת ומשכר עבודה", "person", "money", "sum", "simple",
     "158", "172", ["form106"]),
    ("socialInsuranceAsEmployeeNotIn106", "תקבול ביטוח לאומי כשכיר שאינו כלול ב-106", "person", "money", "sum", "simple",
     "194", "196", ["socialInsurance"]),
    ("socialInsuranceDirect", "תקבול ביטוח לאומי שלא התקבל כשכיר", "person", "money", "sum", "simple",
     "250", "270", ["socialInsurance"]),
    ("nonBookkeepingIncome", "הכנסה שאינה חייבת בניהול ספרים", "person", "money", "sum", "review",
     "150", "170", ["other"]),
    ("industrialShifts", "עבודה במשמרות בתעשייה", "person", "money", "sum", "simple",
     "068", "069", ["form106"]),
    ("taxableRetirement", "מענק פרישה וקצבה חייבים", "person", "money", "review", "blocked",
     "258", "272", ["form161", "form106"]),

    ("withheldSalaryTax", "מס שנוכה ממשכורת ומקצבאות", "household", "money", "sum", "simple",
     "042", None, ["form106"]),
    ("withheldInterestTax", "ניכוי במקור מריבית", "household", "money", "sum", "review",
     "043", None, ["form867"]),
    ("withheldOtherTax", "ניכוי במקור מהכנסות אחרות", "household", "money", "sum", "review",
     "040", None, ["other"]),

    ("insuredIncome", "הכנסה מבוטחת", "person", "money", "sum", "review",
     "244", "245", ["form106"]),
    ("employerPension", "הפקדות המעביד לקופת גמל לקצבה", "person", "money", "sum", "review",
     "248", "249", ["form106"]),
    ("employeePensionCredit", "תשלומים לקצבה כעמית שכיר", "person", "money", "sum", "simple",
     "045", "086", ["form106", "pensionContributionCert"]),
    ("lifeInsuranceRisk", "ביטוח חיים, מרכיב הריסק", "person", "money", "sum", "simple",
     "036", "081", ["form106", "lifeInsuranceCert"]),
    ("survivorsPension", "ביטוח קצבת שאירים", "person", "money", "sum", "simple",
     "140", "240", ["form106", "lifeInsuranceCert"]),
    ("recreationReduction", "השתתפות זמנית, הפחתת דמי הבראה", "person", "money", "sum", "review",
     "011", "012", ["form106"]),

    ("donations", "תרומות למוסדות ציבור", "person", "money", "sum", "simple",
     "037", "237", ["donationReceipt"]),
    ("institutionCare", "החזקת בן משפחה במוסד", "person", "money", "sum", "simple",
     "132", "232", ["form116A", "form127"]),
    ("commemoration", "הוצאות להנצחת זכרו של מי שנספה", "person", "money", "sum", "review",
     "143", "144", ["other"]),
    ("eilatIncome", "הכנסה מיגיעה אישית שהופקה באילת", "person", "money", "sum", "simple",
     "139", "183", ["form106"]),

    ("capitalSalesTurnover", "מחזור מכירות מניירות ערך סחירים", "household", "money", "review", "simple",
     "256", None, ["form1322", "form867"]),
    ("capitalFormCount", "מספר טופסי רווח הון שצורפו", "household", "count", "single", "simple",
     "054", None, ["form1322"]),
    ("capitalLossCarryForward", "הפסדי הון שלא קוזזו, להעברה לשנה הבאה", "household", "money", "single", "simple",
     "166", None, ["form1322"]),

    ("exemptDisability95", "הכנסות פטורות לפי סעיף 9(5)", "person", "money", "sum", "blocked",
     "109", "309", ["disabilityApproval", "blindCert"]),
    ("exemptResidentialRent", "הכנסה פטורה משכר דירה למגורים", "household", "money", "sum", "review",
     "332", None, ["other"]),
    ("totalExempt", "סך ההכנסות הפטורות", "household", "money", "sum", "review",
     "209", None, ["other"]),
    ("residentialRent10", "הכנסה משכר דירה למגורים, מסלול 10%", "household", "money", "sum", "simple",
     "222", None, ["other"]),
    ("housePropertyIncome", "הכנסה מנכס בית", "household", "money", "sum", "blocked",
     "059", None, ["other"]),

    # Income at fixed rates, section D of the form.
    ("illegalProvidentWithdrawal", "משיכה שלא כדין מקופת גמל", "person", "money", "sum", "simple",
     "213", "313", ["other"]),
    ("otherRegularRateIncome", "הכנסות אחרות בשיעורי מס רגילים שאינן מיגיעה אישית", "household", "money", "sum", "simple",
     "167", None, ["other"]),
    ("interestSecurities15", "ריבית על ניירות ערך ודיבידנד ממפעל מאושר, 15%", "household", "money", "sum", "simple",
     "060", None, ["form867"]),
    ("interestSecurities20", "ריבית על ניירות ערך, עד 20%", "household", "money", "sum", "simple",
     "067", None, ["form867"]),
    ("interestSecurities25", "ריבית על ניירות ערך, עד 25%", "household", "money", "sum", "simple",
     "157", None, ["form867"]),
    ("dividendRedeemableShares25", "דיבידנד ורווח ממניות הניתנות לפדיון, 25%", "household", "money", "sum", "simple",
     "141", None, ["form867"]),
    ("interestSecurities35", "ריבית על ניירות ערך ומניות לפדיון, 35%", "household", "money", "sum", "simple",
     "050", None, ["form867"]),
    ("depositInterest15", "ריבית על פקדונות ותוכניות חיסכון, 15%", "household", "money", "sum", "simple",
     "078", None, ["form867"]),
    ("depositInterest20", "ריבית על פקדונות ותוכניות חיסכון, עד 20%", "household", "money", "sum", "simple",
     "126", None, ["form867"]),
    ("depositInterest25", "ריבית על פקדונות ותוכניות חיסכון, עד 25%", "household", "money", "sum", "simple",
     "142", None, ["form867"]),
    ("gambling35", "הימורים, הגרלות ופרסים, 35%", "household", "money", "sum", "simple",
     "227", None, ["other"]),
    ("renewableEnergyRent31", "השכרת מקרקעין לפי חוק אנרגיות מתחדשות, 31%", "household", "money", "sum", "simple",
     "335", None, ["other"]),

    ("bankAccountNumber", "מספר חשבון בנק להחזר", "household", "account", "single", "simple",
     "277", None, ["bankProof"]),
    ("bankBranchCode", "סמל בנק וסניף", "household", "account", "single", "simple",
     "278", None, ["bankProof"]),
]

# Keys the simulator export leaves out, because the simulator either derives them
# or takes them on a different screen. Excluding here, rather than writing a second
# map, is what keeps a single summation rule.
SIMULATOR_EXCLUDE = [
    "nonBookkeepingIncome",
    "gambling35",
    "renewableEnergyRent31",
    "taxableRetirement",
    "industrialShifts",
    "lifeInsuranceRisk",
    "survivorsPension",
    "employeePensionCredit",
    "donations",
    "institutionCare",
    "commemoration",
    "eilatIncome",
    "withheldInterestTax",
    "withheldOtherTax",
    "capitalSalesTurnover",
    "capitalFormCount",
    "capitalLossCarryForward",
    "exemptDisability95",
    "exemptResidentialRent",
    "totalExempt",
    "residentialRent10",
    "housePropertyIncome",
    "recreationReduction",
    "bankAccountNumber",
    "bankBranchCode",
]

NOTES = [
    "ההבחנה בין 250/270 לבין 194/196 היא אופן התקבול מביטוח לאומי: ישירות, או כשכיר. "
    "תקבול כשכיר שכן מופיע ב-106 נכלל ב-158/172 ואינו נרשם שוב.",
    "השדות 042, 043 ו-040 הם שדות סך הכל למשק הבית, גם כשהטופס מציג שורות נפרדות לכל בן זוג.",
    "שדה 043 מסכם ניכוי במקור מריבית רק מהכנסות שנכללו בשדות 078, 126 ו-142. "
    "ניכוי מהכנסות אחרות נרשם ב-040.",
    "קיום הכנסה משכר דירה אינו פוסל 135. שדה 222 הוא מסלול 10% ושדה 332 הוא הפטור.",
    "023/131 ו-132/232 חלופיים לאותו ילד: אי אפשר לקבל גם נקודות זיכוי וגם זיכוי החזקה במוסד.",
]


# Field keys whose codes exist in some tax years and not in others. A key may
# be absent from a year's map only if it is named here, so a typo in a code can
# never quietly drop a field from the form.
YEAR_SPECIFIC_KEYS = {
    "recreationReduction": "קודים 011/012, הוראת שעה בשנות המס 2024 ו-2025 בלבד",
    "housePropertyIncome": "קוד 059, קיים עד שנת המס 2024 ובוטל ב-2025",
}


def build(tax_year, out):
    catalog = json.loads((out / "fields.json").read_text(encoding="utf-8"))
    codes = catalog["codes"]

    fields = {}
    form135 = {}
    producers = {}
    skipped = []
    for key, label, scope, kind, agg, profile, reg, partner, docs in FIELDS:
        if key in fields:
            raise SystemExit("duplicate field key %s" % key)
        if any(c is not None and c not in codes for c in (reg, partner)):
            if key not in YEAR_SPECIFIC_KEYS:
                raise SystemExit(
                    "field %s maps to a code that %s's catalog does not have, and it is "
                    "not declared year-specific" % (key, tax_year)
                )
            skipped.append(key)
            continue
        for code in (reg, partner):
            if code is None:
                continue
            if code not in codes:
                raise SystemExit("code %s is not in the catalog" % code)
            if code in producers:
                raise SystemExit("code %s already produced by %s" % (code, producers[code]))
            producers[code] = key
        expected_role = "household" if partner is None else "registered"
        if codes[reg]["role"] != expected_role:
            raise SystemExit("code %s has role %s, expected %s" % (reg, codes[reg]["role"], expected_role))
        if partner is not None and codes[partner]["role"] != "partner":
            raise SystemExit("code %s should carry role partner" % partner)

        fields[key] = {
            "label": label,
            **({"rateBps": FIXED_RATE_BPS[key]} if key in FIXED_RATE_BPS else {}),
            **({"depositInterest": True} if key in DEPOSIT_INTEREST_KEYS else {}),
            "scope": scope,
            "kind": kind,
            "aggregation": agg,
            "profile": profile,
            "min": 0,
            "sourceDocuments": docs,
        }
        form135[key] = (
            {"household": reg} if partner is None else {"registered": reg, "partner": partner}
        )

    excludes = [k for k in SIMULATOR_EXCLUDE if k in fields]
    for key in SIMULATOR_EXCLUDE:
        if key not in fields and key not in YEAR_SPECIFIC_KEYS:
            raise SystemExit("simulator exclude names unknown key %s" % key)

    notes = list(NOTES)
    for key in skipped:
        notes.append(f"השדה {key} אינו קיים בשנת המס {tax_year}: {YEAR_SPECIFIC_KEYS[key]}.")

    doc = {
        "schemaVersion": 1,
        "taxYear": tax_year,
        "form": "135",
        "fields": fields,
        "targets": {
            "form135": form135,
            "simulator": {"extends": "form135", "exclude": excludes, "overrides": {}},
        },
        "notes": notes,
    }
    p = out / "targets.json"
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    print("wrote", p, "fields:", len(fields), "codes mapped:", len(producers))


def main():
    root = pathlib.Path(__file__).resolve().parents[1]
    for year_dir in sorted((root / "data" / "tax").iterdir()):
        if (year_dir / "fields.json").exists():
            build(int(year_dir.name), year_dir)


if __name__ == "__main__":
    main()
