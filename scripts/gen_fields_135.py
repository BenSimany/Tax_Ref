# -*- coding: utf-8 -*-
"""Generates data/tax/2025/fields.json - the full field catalog of form 135 (tax year 2025).
Source: the official accessible PDF of form 135/2025, including its explanatory pages.
Every entry here was read off that PDF. Nothing is inferred."""
import json
import pathlib

# (code, pair, label, section, line, kind, note)
# pair: the code for the OTHER spouse. "" = single / household field.
# kind: money | count | flag | date | code | account
F = [
    # --- section B: identification / bank ---
    ("277", "", "מספר חשבון בנק להחזר", "B", None, "account",
     "החשבון על שם בן הזוג הרשום. נדרשת אסמכתה: צילום המחאה או אישור בנק."),
    ("278", "", "סמל בנק וסמל סניף", "B", None, "account", "נרשם יחד עם 277."),

    # --- section C: personal-exertion income at regular rates ---
    ("150", "170", "הכנסה שאינה חייבת בניהול ספרים (שכר סופרים, מרצים, דירקטורים, אומנים)", "C", 1, "money",
     "אם נדרשות הוצאות כנגד ההכנסה חובה למלא טופס 1301 ולא 135."),
    ("250", "270", "תקבולים והחזרים חייבים מביטוח לאומי שלא התקבלו כשכיר", "C", 2, "money",
     "דמי אבטלה, דמי לידה, שמירת היריון, מילואים, פגיעה בעבודה, כשלא התקבלו כשכיר."),
    ("194", "196", "תקבולים חייבים מביטוח לאומי בגין הכנסה כשכיר שאינם כלולים בטופס 106", "C", 2, "money",
     "אותם סוגי תקבולים, אך שהתקבלו כשכיר ואינם מופיעים ב-106. ההבחנה בין 250/270 לבין 194/196 היא לפי אופן התקבול."),
    ("158", "172", "הכנסה ממשכורת ומשכר עבודה", "C", 3, "money",
     "מועתק מטופסי 106, סך כל התשלומים החייבים במס, וכולל תקבולי ביטוח לאומי שהתקבלו כשכיר. מספר הסעיף ב-106 זהה למספר השדה."),
    ("068", "069", "עבודה במשמרות בתעשייה", "C", 4, "money",
     "מלוא שכר המשמרות מתוך 106. מזכה בזיכוי 15% עד תקרה."),
    ("258", "272", "הסכום החייב במס של מענקי פרישה ושל קצבאות", "C", 5, "money",
     "ממעביד, מקופת גמל, מחברת ביטוח, קצבאות שאירים שאינן מביטוח לאומי, ואובדן כושר עבודה. מענק פרישה מחייב צירוף 161."),

    # --- section D: non-personal-exertion income ---
    ("213", "313", "משיכות שלא כדין מקופת גמל, מס 35%", "D", 7, "money",
     "בשיעור הקבוע 35% ניתנות רק נקודות זיכוי בסיסיות, תושב ונסיעות."),
    ("167", "", "הכנסות אחרות בשיעורי מס רגילים שאינן מיגיעה אישית", "D", 8, "money",
     "למשל השכרת ציוד, או קצבה שלא ממעביד ולא מקופת גמל."),
    ("060", "", "ריבית על ניירות ערך, ריבית ורווחים מקופת גמל ודיבידנד ממפעל מאושר, 15%", "D", 9, "money",
     "מועתק מטופס 867ג."),
    ("067", "", "ריבית על ניירות ערך וריבית מקופת גמל, עד 20%", "D", 10, "money", "מועתק מטופס 867ג."),
    ("157", "", "ריבית על ניירות ערך וריבית מקופת גמל, עד 25%", "D", 11, "money", "מועתק מטופס 867ג."),
    ("141", "", "דיבידנד ורווח ממניות הניתנות לפדיון, 25%", "D", 12, "money", "מועתק מטופס 867ג."),
    ("050", "", "ריבית על ניירות ערך, משיכות שלא כדין ומניות לפדיון, 35%", "D", 13, "money",
     "כולל ריבית על ניירות ערך זרים שצמחה עד תום שנת המס 2004."),
    ("078", "", "ריבית על פקדונות ותוכניות חיסכון, 15%", "D", 14, "money",
     "לפני פטורים לפי סעיפים 125ד ו-125ה. כולל הכנסת ילדים עד גיל 18."),
    ("126", "", "ריבית על פקדונות ותוכניות חיסכון, עד 20%", "D", 15, "money", "כנ\"ל."),
    ("142", "", "ריבית על פקדונות ותוכניות חיסכון, עד 25%", "D", 16, "money", "כנ\"ל."),
    ("222", "", "הכנסה משכר דירה למגורים או אנרגיות מתחדשות, מסלול 10%", "D", 17, "money",
     "קיום הכנסה משכר דירה אינו פוסל 135. מחזיק דירה יחידה רשאי להפחית שכר דירה ששילם עד 90,000 ש\"ח, ואז נדרש נספח ב, טופס 1321."),
    ("227", "", "הימורים, הגרלות ופרסים, 35%", "D", 18, "money",
     "פטור לזכייה בודדת עד 33,840 ש\"ח, ומעליה הפטור נשחק שקל בשקל."),
    ("335", "", "השכרת מקרקעין לפי חוק אנרגיות מתחדשות, 31%", "D", 19, "money", "החלק העולה על התקרה המתואמת."),

    # --- section E: exempt income ---
    ("109", "309", "הכנסות פטורות לפי סעיף 9(5), נכה 100% או עיוור", "E", 20, "money",
     "תקרות 2025: מיגיעה אישית 445,200; מקבל תגמול ממשרד הביטחון או פעולות איבה 684,000; שלא מיגיעה אישית 81,960. נדרש אישור פקיד שומה."),
    ("332", "", "הכנסה פטורה משכר דירה למגורים", "E", 20, "money", "התקרה המתואמת לשנת 2025 היא 5,654 ש\"ח לחודש."),
    ("209", "", "סך כל ההכנסות והרווחים הפטורים", "E", 21, "money", "כולל את 109/309 ואת 332, בפירוט סוג וסכום."),

    # --- section F: capital gains on traded securities ---
    ("054", "", "מספר טופסי רווח הון שצורפו", "F", 22, "count", "נספח ג, טופס 1322. בדרך כלל טופס אחד."),
    ("256", "", "סך מחזורי המכירות מרווח הון מניירות ערך סחירים", "F", 23, "money",
     "מנספח ג, טופס 1322. המקור הוא טופס 867א+ב."),
    ("166", "", "הפסדי הון שלא קוזזו, להעברה לשנת המס הבאה", "F", 24, "money", "ללא הפסדי חו\"ל."),

    # --- section G: personal deductions ---
    ("112", "113", "ביטוח אובדן כושר עבודה בשל הכנסה כעצמאי", "G", 25, "money", "ניכוי."),
    ("206", "207", "ביטוח אובדן כושר עבודה לשכיר לפי חישוב בטופס 134", "G", 26, "money", "חובה לצרף טופס 134."),
    ("135", "180", "תשלומים לקופת גמל לקצבה כעמית עצמאי, ניכוי", "G", 27, "money",
     "שים לב שקוד השדה 135 זהה למספר הטופס. לחלופין ניתן לרשום ב-268/269 כזיכוי."),
    ("030", "089", "דמי ביטוח לאומי ששולמו בגין הכנסה שאינה הכנסת עבודה", "G", 28, "money",
     "רק כעצמאי או כגמלאי. לא קנסות, לא הפרשי הצמדה וריבית, ולא מס בריאות."),
    ("116", "117", "ניכוי בגין השקעה בחיפושי נפט", "G", 29, "money", "מצורף טופס 858י."),
    ("244", "245", "הכנסה מבוטחת", "G", 30, "money",
     "מתוך טופסי 106. השכר שבגינו זכאי לקצבה או שהמעסיק הפריש בעדו הפרשות סוציאליות."),
    ("248", "249", "הפקדות המעביד לקופת גמל לקצבה", "G", 31, "money", "מתוך טופסי 106."),
    # Printed as item 32, after 248/249 at item 31. Read off the printed form and
    # off the accessible PDF, where the item number follows the label (". 32").
    ("011", "012", "השתתפות זמנית, הפחתת דמי הבראה", "G", 32, "money",
     "הוראת שעה שחלה בשנות המס 2024 ו-2025 בלבד. מתוך 106."),

    # --- section H: credit points ---
    ("020", "", "תושב או תושבת ישראל", "H", 33, "flag",
     "שתי נקודות תושב ועוד רבע נקודה בעד נסיעה. אישה זכאית לחצי נקודה נוספת. סך הכל 2.25 לגבר ו-2.75 לאישה."),
    ("021", "", "זיכוי בעד בן או בת הזוג", "H", 34, "flag",
     "זיכוי תושב לבן הזוג בחישוב נפרד, או נקודת זיכוי בעד בן זוג שהגיע לגיל פרישה או עיוור או נכה לפי 9(5)."),
    ("260", "262", "מספר ילדים בחזקתי לפי קבוצת גיל, עמודה 1", "H", 35, "count",
     "קבוצות הגיל בטופס הן נולד, 1-2, 3, 4-5, 6-17, 18. נשוי, ילדים בחזקתי. לא נשוי, ילדים בחזקתי שבגינם מתקבלת קצבת ילדים."),
    ("190", "291", "מספר ילדים שאינם בחזקתי לפי קבוצת גיל, עמודה 2", "H", 35, "count",
     "נשוי, ילדיי שאינם בחזקתי. לא נשוי, ילדים שאינם בחזקתי או שבגינם אינני מקבל קצבת ילדים."),
    ("022", "", "הורה יחיד, ילדים שאין להם הורה שני רשום או שנפטר", "H", 35, "count",
     "בנוסף לרישום אותם ילדים בשדה 260."),
    ("361", "362", "דחיית נקודת זיכוי בגין ילדים שנולדו בשנת המס, טופס 116ד", "H", 35, "count",
     "האם רשאית להעביר נקודת זיכוי אחת מתוך נקודות שנת הלידה לשנה העוקבת, וכן לדרוש בשנה זו נקודה שנדחתה משנה קודמת."),
    ("026", "", "הורה במשפחה חד הורית שהילדים בחזקתו ומקבל בגינם קצבת ילדים", "H", 36, "flag",
     "נדרש לסמן גם אם ההורה מנהל משק בית משותף עם יחיד אחר, כן=1 או לא=2. נקודת הזיכוי מותנית באי ניהול משק בית משותף."),
    ("029", "129", "השתתפות בכלכלת ילדים שטרם מלאו להם 19", "H", 37, "count",
     "להורה החי בנפרד, שאינו מחזיק בילדים ואינו מקבל קצבת ילדים, נקודת זיכוי אחת."),
    ("028", "153", "תשלום דמי מזונות לבן זוג לשעבר", "H", 38, "flag", "רק למי שנשוי בשנית, נקודת זיכוי אחת."),
    ("023", "131", "מספר ילדים עם מוגבלות שבגינם נדרשות נקודות זיכוי", "H", 39, "count",
     "שתי נקודות זיכוי לכל ילד. נדרש טופס 116א. לא ניתן לקבל גם זיכוי החזקה במוסד, 132/232, וגם נקודות אלו לאותו ילד. מותנה בתקרת הכנסות נטול היכולת."),
    ("295", "296", "תושב חוזר מוטב, תאריך החזרה", "H", 41, "date", "זכאי לנקודות זיכוי בדומה לעולה חדש מיום ההגעה."),
    ("224", "324", "חייל או חיילת משוחררת, תאריך שחרור משירות סדיר", "H", 42, "date",
     "שירות סדיר כולל צה\"ל, משמר הגבול, משטרה ושירות לאומי התנדבותי."),
    ("024", "124", "מספר חודשי שירות מלאים בשירות סדיר", "H", 42, "count", "נרשם לצד 224/324."),
    ("181", "182", "קוד מטופס 119 ושנת סיום לימודים, וכן שנת סיום התמחות", "H", 43, "code",
     "קוד 1 הוא תואר ראשון, 2 הוא תואר שני, 12 הוא זכאות בשני תארים באותה שנה. ההטבה מותנית בכללי סעיפים 40ג ו-40ד לפי שנת הסיום."),

    # --- section I: personal credits ---
    ("036", "081", "תשלומים לביטוח חיים, מרכיב הריסק בלבד", "I", 44, "money",
     "כולל הסכומים מטופסי 106. ניתן במקרים מסוימים לחלק בין בני הזוג."),
    ("140", "240", "תשלומים לביטוח קצבת שאירים", "I", 45, "money", "כולל הסכומים מטופסי 106. ניתן לחלק בין בני הזוג."),
    ("045", "086", "תשלומים לקצבה כעמית שכיר", "I", 46, "money",
     "מועתק מטופס 106 מסעיף שמספרו זהה למספר השדה. ניתן לחלק בין בני הזוג."),
    ("268", "269", "תשלומים לקופת גמל לקצבה כעמית עצמאי, זיכוי", "I", 47, "money", "חלופה ל-135/180."),
    ("132", "232", "זיכוי בעד החזקת בן משפחה במוסד", "I", 48, "money",
     "בן זוג או הורה משותקים, עיוורים או בלתי שפויים, או ילד משותק, עיוור או עם מוגבלות שכלית התפתחותית. נדרשים טופס 127, טופס 116א וקבלות מקוריות. חלופי ל-023/131."),
    ("037", "237", "תרומות למוסדות ציבור ולקרן לאומית", "I", 49, "money",
     "לשנת 2025 הסכום המינימלי המזכה הוא 207 ש\"ח והמרבי 10,354,816 ש\"ח או 30% מההכנסה החייבת, הנמוך מביניהם. בשידור מקוון מוצג פירוט ממערכת התרומות הדיגיטלית ואין צורך בקבלות. ניצול עודף משנים קודמות מחייב טופס 1301."),
    ("143", "144", "הוצאות להנצחת זכרו של מי שנספה במערכה או בפעולות איבה", "I", 50, "money",
     "זיכוי 30% מההוצאה, לבן משפחה: בן זוג, בן, אח, הורה, נכד, חתן, גיס."),
    ("139", "183", "תושב אילת, הכנסה מיגיעה אישית שהופקה באילת", "I", 51, "money",
     "לשנת 2025 הנחה של 10% עד הכנסה של 268,560 ש\"ח."),

    # --- section J: turnover and withholding ---
    ("294", "", "סך המחזור מהשכרה, מריבית ומהכנסות אחרות בשיעורים רגילים", "J", 53, "money",
     "ללא מע\"מ, ולא כולל משכורת, שכר עבודה וקצבאות."),
    ("042", "", "מס הכנסה שנוכה במקור ממשכורת, משכר עבודה ומקצבאות", "J", 54, "money",
     "שדה סך הכל למשק הבית, סכימה של כל טופסי 106 של שני בני הזוג. בטופס מופיעות שורות נפרדות לבן הזוג הרשום ולבן או בת הזוג, אך הקוד הוא על הסך."),
    ("043", "", "ניכוי במקור מריבית", "J", 55, "money",
     "מסוכם מטופסי 867, ורק מהכנסות שנכללו בשדות 078, 126 ו-142, כולל של ילדים עד גיל 18."),
    ("040", "", "סך הכל שנוכה במקור מהכנסות אחרות הכלולות בדוח", "J", 56, "money",
     "מסוכם מטופסי 837 ו-857. ללא מקדמות וללא מס ששולם בחו\"ל."),

    # --- transmitter section, printed on the form and used by the online screens ---
    ("093", "193", "הנחת יישוב, אחוז הנחה, קוד תקרה ומספר חודשים", "T", 52, "code",
     "אזור לשימוש המשדר. לכל יישוב מוטב יש שיעור הנחה ותקרה לשנה."),
    ("287", "327", "הנחת יישוב מוטב או זיכוי חייל, אחוז, קוד תקרה וחודשים", "T", 52, "code",
     "לא יינתן זיכוי חייל בנוסף לזיכוי תושב בשל אותה תקופה."),
    ("096", "111", "יישוב מזכה נוסף באותה שנה, אחוז, קוד תקרה וחודשים", "T", 52, "code",
     "משמש כשהנישום עבר במהלך השנה ליישוב מזכה אחר."),
    ("044", "088", "עולה חדש, מספר חודשים לפי מקטע 1/12, 1/6, 1/4", "T", 40, "code",
     "לוח הזכאות הוא 42 חודשים לעולים עד 31.12.2021 ו-54 חודשים לעולים מ-1.1.2022."),
    ("235", "236", "תושב חוזר מוטב, מספר חודשים לפי מקטע", "T", 41, "code", "מקבילה ל-044/088."),
    ("273", "274", "תאריך הגעה וסוג מעמד", "T", 40, "code", "1 הוא עולה חדש, 2 הוא תושב חוזר ותיק, 3 הוא תושב חוזר."),
    ("038", "082", "סכום לזיכוי לפי מקטע 1/12, 1/6, 1/4", "T", None, "money", "אזור המשדר."),
    ("307", "", "סוג הכנסות מיוחדות", "T", None, "code", "2 הוא אינטרנט, 3 הוא אנרגיות מתחדשות, 4 הוא שניהם."),
    ("014", "", "ניכויים במקור גבוהים מהכנסות", "T", None, "code",
     "01 הוא שדות 040 ו-043 גדולים מההכנסות שאינן משכר או מקצבה, 02 הוא שדה 042 גדול מההכנסות משכר או מקצבה, 12 הוא שני המצבים."),
]

SECTIONS = {
    "B": "ב. פרטים אישיים",
    "C": "ג. הכנסות מיגיעה אישית החייבות בשיעורי מס רגילים",
    "D": "ד. הכנסות חייבות שאינן מיגיעה אישית",
    "E": "ה. הכנסות ורווחים פטורים ובלתי חייבים במס",
    "F": "ו. רווחי הון מניירות ערך סחירים",
    "G": "ז. ניכויים אישיים",
    "H": "ח. נקודות זיכוי מהמס",
    "I": "ט. זיכויים אישיים",
    "J": "י. מחזור למקדמות וניכויים במקור",
    "T": "לשימוש המשדר",
}

# Section A is a set of declarations, not numeric codes.
DECLARATIONS = [
    ("reportScope", "הדוח הוא על הכנסותיי והכנסות בן או בת זוגי, או על הכנסותיי בלבד", ["joint", "selfOnly"]),
    ("refundRequest", "אני מגיש דוח למרות שאיני חייב, בקשה להחזר מס", ["yes", "no"]),
    ("spouseFilesSeparately", "בן או בת זוגי מגיש דוח נפרד, מצורף הדוח או ההצהרה", ["yes", "no"]),
    ("spouseHasNoIncome", "אין הכנסה לבן או בת הזוג", ["yes", "no"]),
    ("blindOrDisabled95", "אני או בן או בת זוגי עיוור או נכה לפי סעיף 9(5) ומקבל גמלה ממשרד הביטחון או פעולות איבה", ["yes", "no"]),
    ("newImmigrant", "עולה חדש", ["yes", "no"]),
    ("veteranReturningResident", "תושב חוזר ותיק", ["yes", "no"]),
    ("returningResidentForeignRelief", "תושב חוזר שחלות על הכנסותיו מחו\"ל הקלות במס", ["yes", "no"]),
    ("arrivalDateRegistered", "תאריך הגעה, בן הזוג הרשום", ["date"]),
    ("arrivalDatePartner", "תאריך הגעה, בן או בת הזוג", ["date"]),
    ("internetActivityIncome", "בשנת המס היו לי הכנסות מפעילות באינטרנט", ["yes", "no"]),
    ("maternitySpreadNextYear", "מבקשת פריסת דמי לידה לשנה הבאה", ["yes", "no"]),
    ("renewableEnergyIncome", "בשנת המס היו לי הכנסות לפי חוק אנרגיות מתחדשות", ["yes", "no"]),
    ("spouseDonationViewConsent", "קיבלתי אישור מבן או בת זוגי לצפות בפירוט התרומות", ["yes", "no"]),
    ("virtualCurrencyIncome", "בשנת המס היו לי הכנסות מימוש מטבע וירטואלי לרבות המרה", ["yes", "no"]),
    ("maritalStatus", "מצב משפחתי בשנת המס", ["single", "married", "widowed", "divorced", "separated"]),
    ("computationType", "סוג חישוב, אזור המשדר", ["separate", "joint", "foreignResident"]),
]

# Eligibility screening, from the form header and the explanatory page.
DISQUALIFIERS = [
    ("businessIncome", "הכנסה מעסק או ממשלח יד"),
    ("microBusiness", "בעל עסק זעיר"),
    ("foreignIncome", "הכנסה מחו\"ל, חייבת או פטורה"),
    ("controllingShareholder", "בעל שליטה בחברה"),
    ("trustIncome", "הכנסות מנאמנות"),
    ("kibbutzMember", "חבר קיבוץ"),
    ("severanceSpread8c", "ביקש פריסת פיצויים לפי סעיף 8(ג)"),
    ("taxableLandBetterment", "שבח חייב"),
    ("nonTradedCapitalGain", "רווח הון שאינו מניירות ערך סחירים"),
    ("mandatoryFiler", "חייב בהגשת דוח שנתי"),
    ("expensesAgainstIncome", "נדרשות הוצאות כנגד ההכנסה, מחייב 1301"),
    ("preMarriageOrInheritedProperty", "הכנסה מרכוש שהיה שנה לפני הנישואין או שהתקבל בירושה, מחייב 1301"),
    ("carriedForwardDonations", "ניצול עודף תרומות משנים קודמות, מחייב 1301"),
    ("excessEmployerContributions", "הפרשות עודפות לקופת גמל או קרן השתלמות מכמה מעסיקים, מחייב טופס 134"),
]


# The last tax year whose form 135 carries field 059, income from house
# property. The 2025 form dropped it, which is what shifts every later item
# number by one between 2024 and 2025.
HOUSE_PROPERTY_LAST_YEAR = 2024

FILLABLE_NOTE = (
    "ה-PDF הרשמי אינו טופס למילוי. נבדק ואין בו AcroForm, Widget או XFA. "
    "לכן התוצר חייב להיות דף העתקה לפי קודים או מסמך שאנחנו מייצרים."
)


def build_codes(fields):
    """Expands the (code, pair, ...) table into the catalog's code map.

    Both spouses' codes come from one row, so a pair can never drift apart.
    Shared by every year's generator; the per-year generators differ only in
    the table they hand in."""
    codes = {}
    for code, pair, label, section, line, kind, note in fields:
        if code in codes:
            raise SystemExit("duplicate code %s" % code)
        codes[code] = {
            "label": label,
            "section": section,
            "sectionTitle": SECTIONS[section],
            "formLine": line,
            "kind": kind,
            "role": "registered" if pair else "household",
            "pairCode": pair or None,
            "note": note,
        }
        if pair:
            if pair in codes:
                raise SystemExit("duplicate pair code %s" % pair)
            codes[pair] = {
                "label": label + " - בן או בת הזוג",
                "section": section,
                "sectionTitle": SECTIONS[section],
                "formLine": line,
                "kind": kind,
                "role": "partner",
                "pairCode": code,
                "note": note,
            }
    return codes


def load_rules(tax_year):
    root = pathlib.Path(__file__).resolve().parents[1]
    return json.loads((root / "data" / "tax" / str(tax_year) / "rules.json").read_text(encoding="utf-8"))


def ils(agorot):
    """Agorot -> a printable shekel figure. Refuses anything but whole shekels,
    because a note that rounds silently is a note that lies."""
    whole, frac = divmod(int(agorot), 100)
    if frac:
        raise SystemExit("note amounts must be whole shekels, got %s" % agorot)
    return f"{whole:,}"


def year_specific_notes(tax_year):
    """The notes that quote a figure which changes from year to year.

    Every figure is read out of that year's rule pack, which is the one place
    the amounts live. Nothing is restated here, so a note can never drift away
    from the number the engine actually computes with."""
    rules = load_rules(tax_year)
    ceilings = rules["ceilings"]
    d = rules["creditRates"]["donations"]
    disability = ceilings["disability9_5"]
    parts = [f"מיגיעה אישית {ils(disability['personalExertionMoreThanAYear'])}"]
    if disability["personalExertionDefenceAllowance"] is not None:
        parts.append(
            "מקבל גמלה ממשרד הביטחון או פעולות איבה "
            + ils(disability["personalExertionDefenceAllowance"])
        )
    parts.append(f"שלא מיגיעה אישית {ils(disability['nonPersonalExertion'])}")
    eilat = ceilings["eilatResidentIncome"]
    rent = ils(ceilings["exemptResidentialRentMonthly"])
    notes = {
        # Field 059 exists only up to HOUSE_PROPERTY_LAST_YEAR; its note is
        # built here so the monthly ceiling has a single owner across the years
        # that print it under 059 and the years that print it under 332.
        "059": (
            "הכנסה מהשכרה שלא למגורים, שכירות מוגנת ודמי מפתח, לרבות מגורים. "
            f"אם הושכרו דירות ליחיד למגורים בלבד ודמי השכירות עלו על {rent} ש\"ח לחודש "
            f"בשנת המס {tax_year}, יש לרשום כאן את החלק העולה על התקרה המתואמת. "
            f"השדה בוטל בטופס של שנת המס {HOUSE_PROPERTY_LAST_YEAR + 1}."
        ),
        "332": (
            f"התקרה המתואמת לשנת {tax_year} היא {rent} ש\"ח לחודש."
            if tax_year > HOUSE_PROPERTY_LAST_YEAR
            else "התקרה המתואמת החודשית לשנה זו מופיעה בדברי ההסבר לשדה 059 ובלוח העזר של אותה שנה."
        ),
        "109": f"תקרות {tax_year}: " + "; ".join(parts) + ". נדרש אישור פקיד שומה.",
        "227": (
            f"פטור לזכייה בודדת עד {ils(ceilings['gamblingExemptionPerPrize'])} ש\"ח, "
            "ומעליה הפטור נשחק שקל בשקל."
        ),
        "037": (
            f"לשנת {tax_year} הסכום המינימלי המזכה הוא {ils(d['min'])} ש\"ח "
            f"והמרבי {ils(d['max'])} ש\"ח או 30% מההכנסה החייבת, הנמוך מביניהם. "
            "בשידור מקוון מוצג פירוט ממערכת התרומות הדיגיטלית ואין צורך בקבלות. "
            "ניצול עודף משנים קודמות מחייב טופס 1301."
        ),
        "139": (
            f"לשנת {tax_year} הנחה של 10% עד הכנסה של {ils(eilat)} ש\"ח."
            if eilat is not None
            else "שיעור ההנחה והתקרה לשנה זו מופיעים בלוח העזר לחישוב מס הכנסה של אותה שנה."
        ),
    }
    return notes


def build_doc(tax_year, fields, sources, verified_on):
    """Wraps a year's field table in the catalog document the loader reads."""
    notes = year_specific_notes(tax_year)
    fields = [
        (code, pair, label, section, line, kind, notes.get(code, note))
        for code, pair, label, section, line, kind, note in fields
    ]
    return {
        "schemaVersion": 1,
        "form": "135",
        "taxYear": tax_year,
        "status": "verified",
        "verifiedOn": verified_on,
        "fillable": False,
        "fillableNote": FILLABLE_NOTE,
        "sections": SECTIONS,
        "codes": build_codes(fields),
        "declarations": [{"key": k, "label": l, "values": v} for k, l, v in DECLARATIONS],
        "disqualifiers": [{"key": k, "label": l} for k, l in DISQUALIFIERS],
        "sources": sources,
    }


def write_doc(doc):
    root = pathlib.Path(__file__).resolve().parents[1]
    out = root / "data" / "tax" / str(doc["taxYear"])
    out.mkdir(parents=True, exist_ok=True)
    p = out / "fields.json"
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    print("wrote", p, "codes:", len(doc["codes"]))


SOURCES_2025 = [
    "https://www.gov.il/BlobFolder/service/reporting-and-payment-2025-annual-tax-report-for-individuals/he/Service_Pages_Income_tax_annual-report-2026_135-2025-ACC.pdf",
    "https://www.gov.il/he/service/itc135",
]


def main():
    write_doc(build_doc(2025, F, SOURCES_2025, "2026-11-13"))


if __name__ == "__main__":
    main()
