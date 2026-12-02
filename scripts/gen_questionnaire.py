# -*- coding: utf-8 -*-
"""Generates data/questionnaire/v1.json.

The questionnaire is a declared graph, not code (master spec 4). A screen never
contains `if (answer === ...)`: it renders whatever the evaluator says is next.

Order of the branches follows the product spec's screen flow, and the screening
section follows the header and explanatory page of form 135.

Condition grammar (evaluated by @tax/questionnaire):
  {"eq": [ref, value]} {"ne": …} {"in": [ref, [v, …]]} {"truthy": ref}
  {"all": [c, …]} {"any": [c, …]} {"not": c}
  A ref is {"answer": "<question key>"}  or  {"const": <value>}
"""
import json
import pathlib

YES_NO = [{"value": "yes", "label": "כן"}, {"value": "no", "label": "לא"}]


def q(key, prompt, kind, **extra):
    node = {"key": key, "prompt": prompt, "kind": kind}
    node.update(extra)
    return node


def answered(key, value="yes"):
    return {"eq": [{"answer": key}, {"const": value}]}


# ---------------------------------------------------------------- screening
# A positive or unknown answer to any of these stops the case being marked ready
# for form 135, and names the alternative form.
SCREENING = [
    q("screen.businessIncome", "האם הייתה לך או לבן או בת הזוג הכנסה מעסק או ממשלח יד?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.microBusiness", "האם אחד מכם היה בעל עסק זעיר?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.foreignIncome", "האם הייתה הכנסה מחו״ל, חייבת או פטורה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.controllingShareholder", "האם אחד מכם היה בעל שליטה בחברה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.trustIncome", "האם היו הכנסות מנאמנות?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.kibbutzMember", "האם אחד מכם חבר קיבוץ?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.severanceSpread8c", "האם ביקשתם פריסת פיצויים לפי סעיף 8(ג)?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.taxableLandBetterment", "האם היה שבח חייב ממכירת זכות במקרקעין?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.nonTradedCapitalGain", "האם היה רווח הון שאינו מניירות ערך סחירים?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.mandatoryFiler", "האם אתם חייבים בהגשת דוח שנתי?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.expensesAgainstIncome", "האם אתם דורשים הוצאות כנגד הכנסה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
    q("screen.preMarriageOrInheritedProperty",
      "האם הייתה הכנסה מרכוש שהיה לאחד מכם שנה לפני הנישואין, או שהתקבל בירושה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      blocksRoute=["form135"], alternative="1301"),
]

# ---------------------------------------------------------------- composition
COMPOSITION = [
    q("report.scope", "על מי הדוח?", "single",
      options=[
        {"value": "selfOnly", "label": "הכנסותיי בלבד"},
        {"value": "joint", "label": "הכנסותיי והכנסות בן או בת זוגי"},
      ]),
    q("person.maritalStatus", "מה היה המצב המשפחתי בשנת המס?", "single",
      options=[
        {"value": "single", "label": "רווק או רווקה"},
        {"value": "married", "label": "נשוי או נשואה"},
        {"value": "widowed", "label": "אלמן או אלמנה"},
        {"value": "divorced", "label": "גרוש או גרושה"},
        {"value": "separated", "label": "פרוד או פרודה"},
      ]),
    q("person.sex", "מה המין לצורך נקודת הזיכוי?", "single",
      options=[{"value": "male", "label": "זכר"}, {"value": "female", "label": "נקבה"}],
      note="לאישה נקודת זיכוי נוספת של חצי נקודה, ולכן השדה נדרש לחישוב."),
    q("person.birthDate", "מה שנת וחודש הלידה?", "yearMonth"),
    q("person.residency", "האם היית תושב ישראל לצורכי מס בשנת המס?", "single",
      options=[
        {"value": "resident", "label": "כן"},
        {"value": "nonResident", "label": "לא"},
        {"value": "unknown", "label": "לא בטוח"},
      ]),
    q("partner.sex", "מה המין של בן או בת הזוג?", "single",
      options=[{"value": "male", "label": "זכר"}, {"value": "female", "label": "נקבה"}],
      showIf=answered("report.scope", "joint")),
    q("partner.registeredSpouse", "מי מכם רשום כבן הזוג הרשום?", "single",
      options=[{"value": "me", "label": "אני"}, {"value": "partner", "label": "בן או בת הזוג"},
               {"value": "unknown", "label": "לא בטוח"}],
      showIf=answered("report.scope", "joint"),
      note="הקוד שמופיע בטופס 106 אינו קובע מי בן הזוג הרשום. הבחירה תקפה לחמש שנים לפחות."),
    q("employers.count", "כמה מעסיקים או משלמים היו בשנת המס?", "number",
      requiresDocuments=["form106"], opensFields=["salary", "withheldSalaryTax"]),
    q("children.any", "האם יש ילדים שטרם מלאו להם 19 בשנת המס?", "yesNo", options=YES_NO),
    q("children.list", "פרטי הילדים: שנת לידה, חזקה, ומוגבלות אם קיימת", "childList",
      showIf=answered("children.any"),
      note="קבוצות הגיל בטופס הן נולד, 1-2, 3, 4-5, 6-17 ו-18. הגיל נקבע לפי השנה שבה מלאו לילד השנים בשנת המס."),
]

# ---------------------------------------------------------------- branches
BRANCHES = [
    q("socialInsurance.any",
      "האם קיבלת תשלומים מהמוסד לביטוח לאומי? למשל דמי אבטלה, דמי לידה, שמירת היריון או מילואים",
      "yesNo", options=YES_NO, requiresDocuments=["socialInsurance"]),
    q("socialInsurance.channel", "כיצד התקבל התשלום?", "single",
      options=[
        {"value": "throughEmployer", "label": "דרך המעסיק, והוא מופיע בטופס 106"},
        {"value": "asEmployeeNotIn106", "label": "דרך המעסיק, אך אינו מופיע בטופס 106"},
        {"value": "direct", "label": "ישירות אליי, לא כשכיר"},
        {"value": "unknown", "label": "לא בטוח"},
      ],
      showIf=answered("socialInsurance.any"),
      opensFields=["socialInsuranceAsEmployeeNotIn106", "socialInsuranceDirect"],
      note="ההבחנה קובעת את היעד: תקבול שכבר כלול ב-106 נספר פעם אחת בשדה השכר, "
           "תקבול כשכיר שאינו ב-106 נרשם בשדות 194 ו-196, ותקבול ישיר בשדות 250 ו-270."),
    q("industrialShifts.any", "האם הייתה עבודה במשמרות בתעשייה?", "yesNo", options=YES_NO,
      requiresDocuments=["form106"], opensFields=["industrialShifts"]),
    q("donations.any", "האם תרמת למוסדות ציבור שאושרו לפי סעיף 46?", "yesNo", options=YES_NO,
      requiresDocuments=["donationReceipt"], opensFields=["donations"]),
    q("donations.carriedForward", "האם אתה מבקש לנצל עודף תרומות משנים קודמות?", "yesNo", options=YES_NO,
      showIf=answered("donations.any"), blocksRoute=["form135"], alternative="1301"),
    q("lifeInsurance.any", "האם שילמת פרמיות לביטוח חיים או לביטוח קצבת שאירים?", "yesNo", options=YES_NO,
      requiresDocuments=["lifeInsuranceCert", "form106"],
      opensFields=["lifeInsuranceRisk", "survivorsPension"]),
    q("pension.any", "האם היו הפקדות לקופת גמל לקצבה או לקרן השתלמות?", "yesNo", options=YES_NO,
      requiresDocuments=["pensionContributionCert", "form106"],
      opensFields=["insuredIncome", "employerPension", "employeePensionCredit"]),
    q("pension.multipleEmployers",
      "האם היו הפקדות מכמה מעסיקים, שההכנסה בגינן עולה על התקרה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("pension.any"), requiresDocuments=["form134"],
      blocksRoute=["form135"], alternative="134",
      note="הפרשות עודפות מכמה מעסיקים מחייבות נספח לחישוב בטופס 134."),
    # A pension and a retirement grant are separate routes: the pension has a
    # computable exemption under section 9A, the grant needs form 161 and
    # possibly spreading, and stays out of the estimate.
    q("pension.received", "האם קיבלת קצבה (פנסיה) בשנת המס?", "yesNo", options=YES_NO,
      requiresDocuments=["form106"], opensFields=["taxableRetirement"]),
    q("pension.months", "בעד כמה חודשים בשנת המס התקבלה הקצבה?", "number",
      showIf=answered("pension.received"),
      note="תקרת הקצבה המזכה נספרת לפי החודשים שבעדם התקבלה הקצבה."),
    q("pension.gross", "מה סך הקצבה שהתקבלה בשנת המס, לפני הפטור?", "money",
      showIf=answered("pension.received")),
    q("pension.severanceGrant",
      "האם משכת מענקי פרישה פטורים ממס ב-32 השנים שלפני גיל הפרישה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("pension.received"), blocksRoute=["estimate"],
      note="משיכה כזו מקטינה את הפטור על הקצבה לפי נוסחת הקיזוז או נוסחת השילוב."),
    q("pension.commuted", "האם הוונת חלק מהקצבה?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("pension.received"), blocksRoute=["estimate"]),
    q("pension.recognised", "האם יש לך קצבה מוכרת?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("pension.received"), blocksRoute=["estimate"],
      note="קצבה מוכרת היא החלק שמקורו בתשלומים שלא זכו לניכוי או לזיכוי, ויש עליו פטור נוסף."),
    # The question has to cover a grant paid on death too, because a survivor
    # who answers "no" here is never asked again and the case goes quietly
    # through a route that does not fit it.
    q("retirement.any", "האם התקבל מענק פרישה או מענק עקב מוות בשנת המס?", "yesNo", options=YES_NO,
      requiresDocuments=["form161", "form106"], opensFields=["taxableRetirement"],
      note="על מענק פרישה הפטור הוא 150% מהמשכורת האחרונה לכל שנת עבודה, עד תקרה שנתית. נדרש טופס 161."),
    q("retirement.grant", "מה סכום המענק שהתקבל בשנת המס?", "money",
      showIf=answered("retirement.any")),
    q("retirement.lastSalary", "מה המשכורת החודשית האחרונה?", "money",
      showIf=answered("retirement.any"),
      note="הפטור נגזר ממנה, ולא מהמענק עצמו."),
    q("retirement.yearsOfWork", "כמה שנות עבודה שולם בעדן המענק?", "number",
      showIf=answered("retirement.any"),
      note="שנה חלקית נספרת לפי חלקה."),
    # A death grant does not belong on form 135 at all: the explanation of
    # field 258/272 covers retirement grants and pensions only, and the taxable
    # part is charged under section 125A at a rate capped at 40%, which is
    # neither the regular ladder nor any rate section D of the form lists.
    q("retirement.onDeath", "האם המענק התקבל עקב מוות?", "yesNo", options=YES_NO,
      showIf=answered("retirement.any"), blocksRoute=["form135", "estimate"], alternative="1301",
      note="מענק עקב מוות פטור עד שתי משכורות לכל שנת עבודה, ועל העודף חל סעיף 125א "
           "שמגביל את שיעור המס ל-40%. לטופס 135 אין שדה למענק כזה, והדיווח הוא בטופס 1301."),
    # Only asked for a retirement grant. The spreading open to survivors is a
    # different thing — backwards, up to six years — and it is one of the
    # routes the death-grant explanation names rather than a yes/no here.
    q("retirement.spreading", "האם ביקשת פריסת הפיצויים לפי סעיף 8(ג)?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf={"all": [answered("retirement.any"), answered("retirement.onDeath", "no")]},
      blocksRoute=["form135"], alternative="1301",
      note="מי שביקש פריסה אינו רשאי להשתמש בטופס 135."),
    # Interest and dividends taxed at source are computable: the rate is
    # printed beside each field and was confirmed against the simulator. Only
    # the capital GAIN itself, which needs form 1322, stays out.
    q("investmentIncome.any", "האם היו ריבית, דיבידנד או רווחים מניירות ערך או מפקדונות?", "yesNo",
      options=YES_NO, requiresDocuments=["form867"],
      opensFields=["interestSecurities15", "interestSecurities20", "interestSecurities25",
                   "interestSecurities35", "dividendRedeemableShares25",
                   "depositInterest15", "depositInterest20", "depositInterest25",
                   "withheldInterestTax"],
      note="כל שורה נרשמת לפי שיעור המס שנוכה עליה, כפי שמופיע בטופס 867."),
    q("capitalMarket.any", "האם מכרת ניירות ערך סחירים בשנת המס?", "yesNo", options=YES_NO,
      requiresDocuments=["form867", "form1322"],
      opensFields=["capitalSalesTurnover", "capitalFormCount", "capitalLossCarryForward"],
      note="הנתונים נלקחים מטופס 867א+ב ומנספח ג, טופס 1322."),
    q("capitalMarket.gain25", "רווח הון ריאלי מניירות ערך, לפני קיזוזים", "money",
      showIf=answered("capitalMarket.any"),
      note="השורה הנפוצה. שיעור המס עליה 25%."),
    q("capitalMarket.gainOther",
      "האם היו רווחים בשיעור אחר: 15% על אג\"ח לא צמודה, 30% לבעל מניות מהותי, או 35% על ני\"ע זרים?",
      "yesNoUnknown", options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("capitalMarket.any"), blocksRoute=["estimate"],
      note="טופס 1322 מדפיס חמש עמודות שיעור. האומדן מכסה את עמודת ה-25% בלבד, "
           "ושאר העמודות דורשות את פירוט העסקאות."),
    q("capitalMarket.currentLoss", "הפסד הון מניירות ערך שנמכרו בשנת המס", "money",
      showIf=answered("capitalMarket.any")),
    q("capitalMarket.carriedLoss", "הפסד הון מניירות ערך שהועבר משנים קודמות", "money",
      showIf=answered("capitalMarket.any"),
      note="הפסד שנוצר משנת 2006 ואילך מקוזז כנגד רווח הון בלבד, ולא כנגד ריבית ודיבידנד."),
    q("capitalMarket.otherLosses", "האם יש הפסד הון שאינו מניירות ערך, או הפסד עסקי?", "yesNoUnknown",
      options=YES_NO + [{"value": "unknown", "label": "לא ידוע"}],
      showIf=answered("capitalMarket.any"), blocksRoute=["estimate"],
      note="כל אחד מהם מוציא את התיק מטופס 135."),
    q("otherIncome.any", "האם היו הכנסות אחרות שאינן מיגיעה אישית, כגון השכרת ציוד?", "yesNo",
      options=YES_NO, opensFields=["otherRegularRateIncome", "housePropertyIncome"],
      note="נרשמות בשיעורי מס רגילים, על סולם נפרד שמונח מעל ההכנסה מיגיעה אישית."),
    q("gambling.any", "האם היו זכיות מהימורים, הגרלות או פרסים?", "yesNo", options=YES_NO,
      opensFields=["gambling35"]),
    q("renewableEnergy.any", "האם הייתה הכנסה מהשכרת מקרקעין לפי חוק אנרגיות מתחדשות?", "yesNo",
      options=YES_NO, opensFields=["renewableEnergyRent31"]),
    q("providentWithdrawal.any", "האם היו משיכות שלא כדין מקופת גמל?", "yesNo", options=YES_NO,
      opensFields=["illegalProvidentWithdrawal"]),
    q("studies.any", "האם סיימת לימודים לתואר אקדמי או לימודי מקצוע?", "yesNo", options=YES_NO,
      requiresDocuments=["form119"]),
    q("studies.kind", "מה סוג הלימודים שסיימת?", "single",
      options=[
        {"value": "bachelor", "label": "תואר ראשון"},
        {"value": "master", "label": "תואר שני"},
        {"value": "vocationalCertificate", "label": "לימודי מקצוע"},
        {"value": "doctorMedicine", "label": "תואר שלישי ברפואה או ברפואת שיניים"},
        {"value": "directTrackDoctorate", "label": "מסלול ישיר לתואר שלישי"},
      ],
      showIf=answered("studies.any")),
    q("studies.finishYear", "באיזו שנה סיימת את הלימודים?", "year",
      showIf=answered("studies.any")),
    q("studies.years", "כמה שנות לימוד אקדמיות למדת לתואר הזה?", "number",
      showIf={"all": [
          answered("studies.any"),
          {"not": {"in": [{"answer": "studies.kind"},
                          {"const": ["doctorMedicine", "directTrackDoctorate"]}]}},
      ]},
      note="מ-2023 הוראת השעה אינה בתוקף, וחלים סעיפי הפקודה המקוריים שבהם מספר שנות הזכאות "
           "שווה למספר שנות הלימוד. לכן השאלה נדרשת למי שסיים מ-2023 ואילך."),
    q("studies.internshipFinishYear", "אם נדרשה התמחות, באיזו שנה סיימת אותה?", "yearOrNone",
      showIf=answered("studies.any")),
    q("studies.alreadyUsed", "האם נקודת הזיכוי בגין התואר נוצלה בשנה קודמת?", "single",
      options=[
        {"value": "no", "label": "לא נוצלה"},
        {"value": "yes", "label": "כבר נוצלה"},
        {"value": "unknown", "label": "לא בטוח"},
      ],
      showIf=answered("studies.any")),
    # Section 39A is verified against the official simulator, so this route no
    # longer blocks the estimate; it asks for the two facts the rule needs.
    q("service.any", "האם אתה חייל משוחרר, לרבות שירות לאומי?", "yesNo", options=YES_NO,
      requiresDocuments=["serviceDischargeProof"]),
    q("service.discharge", "מה חודש ושנת השחרור משירות סדיר?", "yearMonth",
      showIf=answered("service.any"),
      note="חלון הזכאות הוא 36 חודשים שתחילתם בחודש שלאחר חודש השחרור. שדות 224 או 324."),
    q("service.months", "כמה חודשי שירות סדיר מלאים?", "number",
      showIf=answered("service.any"),
      note="גבר ששירת 23 חודשים מלאים ואישה ששירתה 22 זכאים לשישית נקודה לכל חודש מזכה. "
           "שירות קצר יותר מזכה בשתים-עשרה-ית. שדות 024 או 124."),
    q("eilat.any", "האם הייתה לך הכנסה מיגיעה אישית שהופקה באילת?", "yesNo", options=YES_NO,
      opensFields=["eilatIncome"],
      note="ההנחה לתושב אילת היא זיכוי של 10% מההכנסה שהופקה באילת, עד תקרה שנתית."),
    q("eilat.months", "כמה חודשים בשנת המס היית תושב אילת?", "number",
      showIf=answered("eilat.any")),
    q("settlement.any", "האם גרת ביישוב מזכה?", "yesNo", options=YES_NO,
      requiresDocuments=["form1312A"]),
    q("settlement.name", "באיזה יישוב מזכה גרת?", "localitySearch",
      showIf=answered("settlement.any"),
      note="שיעור ההנחה, תקרת ההכנסה וקוד התקרה לשדות 093 או 193 נלקחים מרשימת היישובים של אותה שנת מס."),
    q("settlement.months", "כמה חודשים בשנת המס גרת ביישוב?", "number",
      showIf=answered("settlement.any"),
      note="החודשים מקטינים את ההכנסה שעליה ניתנת ההנחה, ולא את התקרה."),
    q("immigrant.any", "האם אתה עולה חדש או תושב חוזר מוטב?", "yesNo", options=YES_NO,
      requiresDocuments=["immigrationCert", "returningResidentCert"]),
    q("immigrant.arrival", "מה תאריך העלייה או החזרה לארץ?", "yearMonth",
      showIf=answered("immigrant.any")),
    q("disability.any", "האם אחד מכם עיוור או נכה 100% לפי סעיף 9(5)?", "yesNo", options=YES_NO,
      requiresDocuments=["disabilityApproval", "blindCert"],
      opensFields=["exemptDisability95"], blocksRoute=["estimate"]),
    q("disabledChild.any", "האם יש ילד עם מוגבלות שבגינו נדרשות נקודות זיכוי?", "yesNo", options=YES_NO,
      requiresDocuments=["form116A"]),
    q("disabledChild.institution",
      "האם שילמת עבור החזקת הילד במוסד, ואתה מעדיף זיכוי על ההוצאה?", "yesNo", options=YES_NO,
      showIf=answered("disabledChild.any"), requiresDocuments=["form116A", "form127"],
      opensFields=["institutionCare"],
      note="לא ניתן לקבל גם שתי נקודות זיכוי וגם זיכוי החזקה במוסד לאותו ילד. יש לבחור."),
    q("institutionCare.disabledIncome",
      "מה סך ההכנסות של בעל המוגבלות ובן או בת זוגו, חייבות ופטורות?", "money",
      showIf=answered("disabledChild.institution"),
      note="הזיכוי מותנה בכך שהן אינן עולות על תקרת השנה."),
    q("institutionCare.disabledHasSpouse", "האם לבעל המוגבלות יש בן או בת זוג?", "yesNo",
      options=YES_NO, showIf=answered("disabledChild.institution"),
      note="התקרה לבני זוג גבוהה מזו של יחיד."),
    q("singleParent.any", "האם אתה הורה במשפחה חד הורית שמקבל קצבת ילדים?", "yesNo", options=YES_NO,
      showIf={"ne": [{"answer": "person.maritalStatus"}, {"const": "married"}]}),
    q("singleParent.sharedHousehold", "האם אתה מנהל משק בית משותף עם יחיד אחר?", "yesNo", options=YES_NO,
      showIf=answered("singleParent.any"),
      note="נקודת הזיכוי מותנית באי ניהול משק בית משותף."),
    q("alimony.any", "האם אתה משלם מזונות לבן זוג לשעבר ונשוי בשנית?", "yesNo", options=YES_NO,
      showIf={"in": [{"answer": "person.maritalStatus"}, {"const": ["divorced", "married", "separated"]}]},
      requiresDocuments=["courtDivorceRuling"]),
    q("maintenance.children",
      "כמה ילדים שאינם בחזקתך אתה נושא בכלכלתם, ואינך מקבל בגינם קצבת ילדים?", "number",
      showIf={"ne": [{"answer": "person.maritalStatus"}, {"const": "single"}]}),
    q("residentialRent.any", "האם הייתה הכנסה משכר דירה למגורים?", "yesNo", options=YES_NO,
      opensFields=["residentialRent10", "exemptResidentialRent"],
      note="הכנסה משכר דירה אינה פוסלת טופס 135. שדה 222 הוא מסלול 10% ושדה 332 הוא הפטור."),
    q("bank.details", "פרטי חשבון הבנק להחזר", "bankAccount",
      requiresDocuments=["bankProof"], opensFields=["bankAccountNumber", "bankBranchCode"],
      stage="submission",
      note="פרטי הבנק נאספים בהכנת ההגשה, אחרי החישוב."),
]

SECTIONS = [
    {"key": "screening", "title": "בדיקת התאמה לטופס 135", "questions": [n["key"] for n in SCREENING]},
    {"key": "composition", "title": "הרכב הדוח והאנשים", "questions": [n["key"] for n in COMPOSITION]},
    {"key": "branches", "title": "נסיבות והטבות", "questions": [n["key"] for n in BRANCHES]},
]


def main():
    root = pathlib.Path(__file__).resolve().parents[1]
    out = root / "data" / "questionnaire"
    out.mkdir(parents=True, exist_ok=True)
    nodes = SCREENING + COMPOSITION + BRANCHES

    seen = set()
    for node in nodes:
        if node["key"] in seen:
            raise SystemExit("duplicate question key %s" % node["key"])
        seen.add(node["key"])

    doc = {
        "schemaVersion": 1,
        "version": "v1",
        "sections": SECTIONS,
        "questions": nodes,
        "notes": [
            "תשובה חיובית או לא ידועה בסעיף הסינון עוצרת סימון כמוכן לטופס 135, ומציגה את הטופס החלופי.",
            "שינוי תשובה מחזיר את הענפים הרלוונטיים לבדיקה ומוציא ערכים שהתייתרו מהסיכום הפעיל.",
            "blocksRoute עם הערך estimate חוסם את האומדן בלבד; הטיוטה נשארת זמינה.",
        ],
    }
    p = out / "v1.json"
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    print("wrote", p, "questions:", len(nodes))


if __name__ == "__main__":
    main()
