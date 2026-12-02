# מפרט מימוש Tax_Ref

תיקייה ריקה. מסמך זה גובר על החלטות המימוש באפיון המוצר הקודם, ומפנה אליו לרצף השאלון. הגרסה הראשונה מטפלת בשנת 2025. היא מכינה טיוטה עם אסמכתאות ומחשבת אומדן רק למסלול השכר המוגדר להלן.

## החלטות להתחלת עבודה

1. אפליקציית דסקטופ ל Windows. Electron, TypeScript ו React. SQLite בתהליך הראשי. אורזים מתקין מקומי באמצעות electron builder. מתחילים בהרצת פיתוח ובאריזה ללא תלות בשירות חיצוני. נועלים גרסאות וכוללים קובץ נעילת תלויות. בצד הממשק אין גישה ל Node, לקבצים או למסד. טוענים תוכן ארוז מקומי בלבד, contextIsolation ו sandbox פעילים, וחוסמים ניווט חיצוני וחיבורים יוצאים. קישורי ממשלה נפתחים בדפדפן החיצוני בעקבות לחיצה מפורשת.
2. מבנה תיקיות src/domain למודל, סכמות וכללי מס טהורים, src/application לפקודות ולתהליך, src/main לתשתיות, src/preload לממשק IPC מצומצם, src/renderer למסכים, data/tax לשנת מס, tests/fixtures לקלטים ותוצאות צפויות. renderer מציג תוצאות וסטטוסים שמוחזרים מהיישום. כל שינוי עובר ולידציה בתהליך הראשי. שכבת domain אינה מייבאת Electron, React או SQLite.
3. חילוץ מקומי בלבד. השתמש ב PDF.js לטקסט ומיקום. נרמל לפי עמוד, קבץ שורות גאומטרית, וחפש צירוף של קוד, תווית ועמודת שנה. התחל בתבנית הרשמית ובתבניות פלט שאומתן מול דוגמאות. מסמך שאינו מזוהה, עמודה דו משמעית או טקסט חסר מובילים להזנה ידנית לצד התצוגה. אין תלות ב OCR בגרסה הראשונה. ממשק Extractor מאפשר להוסיף OCR מקומי בהמשך בלי לשנות את מודל המס. אין שימוש במודל ענן. רמת הביטחון היא קטגוריה של כללים, בלי אחוז מומצא ובלי אישור אוטומטי.
4. כל טיוטה מקושרת לשנת מס ולגרסת כללים ומפה. תצורת 2025 בלבד פעילה. שנים אחרות מוצגות רק כאשר הותקנו ונבדקו מפת שדות, כללים ומבחני קבלה עבורן. חלון השנים לפי דף הרשות הוא 2020 עד 2025 בשנת 2026, והצגתו אינה סימון תמיכה.
5. התוצר הוא דף העתקה לפי קודים להדפסה, ייצוא JSON מקומי שמכיל קודים וערכים מאושרים, ורשימת מסמכים. בדקתי את קובץ 135 הרשמי המקושר להלן באמצעות pdfinfo. התוצאה הייתה Form: none. הגשה בפועל מתבצעת בנפרד במערכת הרשות. מפת השידור המזוהה עדיין טעונה אימות.

## חוזי תחום

```ts
type Id = string
type Agorot = number
type Role = "registered" | "partner"
type DocumentKind = "form106" | "form867" | "socialInsurance" | "form1312A" | "form119" | "form134" | "form161" | "form116A" | "bankProof" | "donation" | "lifeInsurance" | "pensionContribution" | "serviceProof" | "immigrationProof" | "disabilityProof" | "other"
type DocumentState = "imported" | "classified" | "extracted" | "needsManual" | "approved" | "rejected" | "superseded"
type CandidateState = "proposed" | "approved" | "rejected"
type FieldState = "missing" | "pending" | "conflict" | "irrelevant" | "approved"
type Evidence = { documentId: Id; page: number; bbox: [number, number, number, number] | null; label: string; raw: string; sourceCode: string | null; column: "current" | "prior" | "unknown" }
type Person = { id: Id; caseId: Id; role: Role }
type TaxCase = { id: Id; year: number; ruleVersion: string; mappingVersion: string; revision: number; reportMode: "single" | "joint" | "unknown"; screening: "pending" | "review" | "supported" }
type Document = { id: Id; caseId: Id; personId: Id | null; taxYear: number | null; kind: DocumentKind; state: DocumentState; digest: string; issuerId: string | null; replacesId: Id | null }
type Candidate = { id: Id; caseId: Id; personId: Id; fieldKey: string; amount: Agorot; state: CandidateState; evidence: Evidence | null; origin: "template" | "manual"; confidence: "matched" | "ambiguous" | "manual" }
type TargetValue = { code: string; state: FieldState; amount: Agorot | null; candidateIds: Id[] }
type ResidencePeriod = { id: Id; personId: Id; localityId: string; from: string; to: string | null; evidenceDocumentIds: Id[] }
type AuditEvent = { caseId: Id; revision: number; timestamp: string; actor: "localUser" | "system"; action: string; entityId: Id; previousState: string | null; nextState: string | null }
```

SQLite עם מפתחות זרים. טבלאות cases, persons, documents, candidates, answers, residence_periods, audit_events. סכמות ולידציה וערכים מותרים נגזרים ממקור טיפוסים אחד. מזהה תיק ושנה עוברים אימות בכל פעולה. סכום נבדק כשלם בטווח הבטוח בכניסה ובקריאה. חישובי ביניים עם BigInt ורציונלים, והמרה רק בגבול היצוא. לא משכפלים טבלת TargetValue ב SQLite. מחשבים אותה מחדש מתוך קלט מאושר ומפה לפי שנה.

ייבוא → סיווג → חילוץ או הזנה ידנית → אישור. מכל מצב פעיל אפשר לדחות. החלפה היא פעולה אטומית של אישור המסמך החדש וסימון הישן כ superseded. עריכת מסמך מאושר פותחת אותו שוב לבדיקה ומבטלת את תרומתו עד אישור מחדש. ערך מתחיל proposed. רק approved נכלל בסיכום. תיקון יוצר מועמד חדש ודוחה את הקודם באותה עסקה. אפס הוא approved עם amount שווה אפס. מצב conflict מופק כשיש כמה מועמדים סותרים לאותו נתון, ומצב missing כשאין מועמד לשדה דרוש. מיקומי מקור מנורמלים ביחס לעמוד, ממקור שמאל עליון, ועמודים ממוספרים החל מ 1. ערך ידני עם מקור מסמך יכול לשמור קישור לעמוד.

פקודות יישום createCase, updateAnswer, importDocument, reviewCandidate, approveDocument, replaceDocument, removeDocument, buildDraft ו exportDraft. כל שינוי כולל expectedRevision. התנגשות מחזירה את הגרסה האחרונה בלי לדרוס. אימות, עדכון נתונים וכתיבת אירוע באותה עסקה. ייבוא קובץ זהה באותו תיק מחזיר את המסמך הקיים. קובץ אחר לאותו מנפיק, אדם ושנה דורש בדיקת החלפה. אין להסיק כפילות מחודשי עבודה חופפים בין מעסיקים. תשלום ישיר נספר רק אם אושר שאינו כלול ב 106.

## פרטיות ואחסון

אחסן מסמכים ונתונים מזהים כמטען מוצפן באמצעות AES GCM ומפתח אקראי מוגן על ידי Electron safeStorage ב Windows. SQLite מחזיק מזהים אטומים ומטענים מוצפנים. נדרש nonce אקראי לכל הצפנה ואימות תג לפני שימוש. לא שומרים PDF או תמונה מפוענחים בתיקיית קבצים זמנית. אין טלמטריה, בקשות רשת, כתיבת נתונים אישיים ללוג או ייצוא אוטומטי. ייצוא גלוי נעשה לפי בקשה. מחיקת תיק מסירה מטענים ומפתח תיק ומנקה את יומן SQLite בהתאם להגדרות האחסון. אין הבטחה למחיקת גיבויים, קבצים שיוצאו או עותקים של מערכת ההפעלה. לוג שינויים מציין מי אישר ומתי ומקשר לגרסת הטיוטה. יש לשמור קובץ מקור מחוץ לכלי לפי בחירת המשתמש.

## נתוני מס 2025

העתק את הבלוק ל data/tax/2025/rules.json. הנתונים מתארים מדרגות שנתיות להכנסה מיגיעה אישית ושווי נקודה. מגבלת ההכנסה כאן היא גבול מוצר שמונע הפעלת אומדן בשלב שבו מס נוסף עשוי להיות רלוונטי. המנוע מקבל נקודות מאומתות כרבעי נקודה במפורש. אין לגזור אותן מהשאלון בגרסה הראשונה. שדות זיכוי נוספים אינם מופעלים עד שיאומתו כלל, מקור, סדר חישוב ותוצאות צפויות.

```json
{
  "schemaVersion": 1,
  "taxYear": 2025,
  "profile": "ordinarySalaryOnly",
  "currency": "ILS",
  "unit": "agorot",
  "pointValue": 290400,
  "brackets": [
    {
      "through": 8412000,
      "bps": 1000
    },
    {
      "through": 12072000,
      "bps": 1400
    },
    {
      "through": 19380000,
      "bps": 2000
    },
    {
      "through": 26928000,
      "bps": 3100
    },
    {
      "through": 56028000,
      "bps": 3500
    },
    {
      "through": null,
      "bps": 4700
    }
  ],
  "exclusiveIncomeLimit": 72156000,
  "source": "https://www.gov.il/BlobFolder/generalpage/income-tax-annual-deductions-booklet/he/generalInformation_income-tax-yearly-deductions-booklet_yearly-deductions-booklet-2025.pdf"
}
```

אלגוריתם אומדן. עבור כל מדרגה חשב את רוחב ההכנסה שבתחומה והכפל בשיעור. חשב זיכוי כמכפלת שווי נקודה ברבעי נקודה חלקי ארבע. מס לאחר זיכוי הוא הגבוה מבין אפס והמס ברוטו פחות הזיכוי. יתרה לטובת המשתמש היא הניכוי המאושר פחות המס המחושב. שמור תוצאה מדויקת עד תצוגה והצג שקלים שלמים בעיגול לשקל הקרוב, כמוסכמת ממשק שטרם אומתה במקרי חצי שקל. אם היתרה שלילית הצג ״אומדן יתרה לתשלום. בדוק את הנתונים לפני שידור הדוח״. חסום אומדן כשיש מידע חסר, יותר מאדם אחד, מקור הכנסה נוסף, תקבול ישיר, הפקדות או הטבות שמחוץ למודל, או שכר בגובה מגבלת ההכנסה ומעלה. כמה מעסיקים מותרים אם יתר התנאים מתקיימים. בלי מסלול מאומת הצג טיוטה וחוסרים.

## מפת שדות משותפת

העתק ל data/tax/2025/fields.json. זו רשימת השדות הפעילים והנבדקים של הגרסה הראשונה. שאר משבצות 135 דורשות הרחבת קטלוג. מפת יעד היא הצהרת נתונים. לכל קוד מותר מפיק אחד. ירושה מהבסיס מסננת שדות שמחוץ לפרופיל, ואפשר לדרוס יעד בלי לשכפל את כלל הסיכום. הקודים הם מחרוזות כדי לשמור אפסים מובילים.

```json
{
  "schemaVersion": 1,
  "taxYear": 2025,
  "fields": {
    "salary": {
      "label": "שכר חייב",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "directEmployeeBenefits": {
      "label": "תקבול שכיר שאינו כלול ב 106",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "withheldSalaryTax": {
      "label": "מס שנוכה משכר וקצבאות",
      "scope": "household",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "insuredSalary": {
      "label": "הכנסה מבוטחת",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "employerPension": {
      "label": "הפקדות מעסיק לקצבה",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "employeePension": {
      "label": "תשלומי עמית שכיר לקצבה",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "sum"
    },
    "industrialShifts": {
      "label": "עבודה במשמרות בתעשייה",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    },
    "taxableRetirement": {
      "label": "קצבה או מענק פרישה חייב",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    },
    "lifeInsurance": {
      "label": "ביטוח חיים",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    },
    "donations": {
      "label": "תרומות",
      "scope": "person",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    },
    "capitalSales": {
      "label": "מחזור מכירות ניירות ערך",
      "scope": "household",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    },
    "depositInterestWithholding": {
      "label": "ניכוי מריבית לפי סוגים בטופס",
      "scope": "household",
      "type": "moneyAgorot",
      "min": 0,
      "aggregation": "review"
    }
  },
  "targets": {
    "form135": {
      "salary": {
        "registered": "158",
        "partner": "172"
      },
      "directEmployeeBenefits": {
        "registered": "194",
        "partner": "196"
      },
      "withheldSalaryTax": {
        "household": "042"
      },
      "insuredSalary": {
        "registered": "244",
        "partner": "245"
      },
      "employerPension": {
        "registered": "248",
        "partner": "249"
      },
      "employeePension": {
        "registered": "045",
        "partner": "086"
      },
      "industrialShifts": {
        "registered": "068",
        "partner": "069"
      },
      "taxableRetirement": {
        "registered": "258",
        "partner": "272"
      },
      "lifeInsurance": {
        "registered": "036",
        "partner": "081"
      },
      "donations": {
        "registered": "037",
        "partner": "237"
      },
      "capitalSales": {
        "household": "256"
      },
      "depositInterestWithholding": {
        "household": "043"
      }
    },
    "simulator": {
      "extends": "form135",
      "exclude": [
        "capitalSales",
        "taxableRetirement",
        "industrialShifts",
        "lifeInsurance",
        "donations",
        "depositInterestWithholding"
      ],
      "overrides": {}
    }
  }
}
```

שדות review מוצגים לאימות, בלי חישוב אוטומטי. מטפלים ב 042 בנפרד מניכוי על סוג תקבול שטרם אומת. 194 ו 196 מופיעים בסעיף 2ב של 135 וגם בסימולטור. ההערה הקודמת שלפיה זה הבדל בין היעדים הייתה שגויה. גוף הטופס מקצה להם תקבולי שכיר שאינם ב 106. דברי ההסבר ל 158 ו 172 בנוסח המונגש עלולים להשתמע אחרת, לכן שומרים את התקבול בנפרד, מונעים כפילות ומבקשים לאמת את היעד במסך השידור. הכנסות שכירות פותחות בדיקה נפרדת, משום שטופס 135 כולל שדה 222 למסלול המתואר בהסברים. עצם קיום שכירות אינו פסילה כללית. בזוג, המשתמש מאשר מי בן הזוג הרשום. הכרעה בין חישוב מאוחד לנפרד נשארת לבדיקה. פרישה, טופס 134, קיזוז הפסדים, פנסיה, ילדים, לימודים, תרומות, יישוב מזכה, ביטוח חיים ומס יסף נאספים לצורך בדיקה. מסמכים מהאזור האישי או ממקור פנסיוני ניתנים לצירוף ידני לפי סוג ומקור, בכפוף לאימות התאמתם.

## סדר ביצוע ובדיקות קבלה

1. צור שלד, טיפוסים ומיגרציה, טען את שני קובצי JSON ובדוק סכמות, כפילות קוד, כיסוי שנה, וסכומים מדויקים. בנה פונקציות טהורות לחישוב ואגרגציה.
2. הוסף תצוגת מסמך, ייבוא, חילוץ לפי תבנית והזנה ידנית. בנה דוגמאות סינתטיות לפורמט הרשמי ולשתי פריסות שונות. שמור golden לכל עמוד כולל עמודה, שורה וסכום צפוי. כלול סריקה, קוד הפוך ב RTL, סכום חסר, שנה אחרת, 106 מתוקן ורכיב שמופיע פעמיים.
3. בנה שאלון, תצוגת מקור, תיקון, טיוטת 135 ורשימת מסמכים. הרץ בדיקות אינטגרציה על תיקונים, ביטול, שמירה לאחר הפעלה מחדש, התנגשות גרסאות וייצוא. הוסף בדיקת E2E מהתחלת טיוטה ועד ייצוא בשני מעסיקים, ובדיקה שאין תעבורת רשת.
4. תרחיש מאומת בסימולטור. שכר 70,000 ועוד 50,000 ש״ח, ניכויים 5,000 ועוד 4,000, 9 רבעי נקודת זיכוי. המס ברוטו 84,120 × 10% ועוד 35,880 × 14% שווה 13,435.20. הזיכוי 2.25 × 2,904 שווה 6,534. היתרה המדויקת 9,000 פחות 6,901.20 שווה 2,098.80. תצוגת סימולטור 2,099 ש״ח לטובת המשתמש. תרחיש רשמי שני עם 110,000 בשדה 158 ועוד 10,000 בשדה 194 נתן אותה תוצאה. זהו מבחן למיפוי ולהיעדר כפילות. אומדן מקומי לתקבול ישיר נשאר חסום. הוסף בדיקות בגבולות מדרגה, תוצאה אפס, תשלום, הכנסה אחרת וחוסר נתונים.
5. לפני שימוש עם נתונים אמיתיים בדוק לפחות דוגמאות פלט מזוהות ומושחרות של ספקי השכר בפועל. אמת בנפרד את מסכי ההגשה המזוהה, את השדות הנדרשים ואת פורמט האסמכתאות. הכיסוי הנוכחי מאפשר להתחיל מימוש, וחישוב מלא לכל 135 ולכל השנים הוא הרחבה שדורשת אימות.

## מקורות ואפיון מוצר

[טופס 135 הרשמי לשנת 2025](https://www.gov.il/BlobFolder/service/reporting-and-payment-2025-annual-tax-report-for-individuals/he/Service_Pages_Income_tax_annual-report-2026_itc135-2025.pdf)

[גרסה מונגשת של 135](https://www.gov.il/BlobFolder/service/reporting-and-payment-2025-annual-tax-report-for-individuals/he/Service_Pages_Income_tax_annual-report-2026_135-2025-ACC.pdf)

[דף ההגשה הרשמי](https://www.gov.il/he/service/itc135)

[סימולטור רשות המסים](https://secapp.taxes.gov.il/shSimulatorMas)

[טופס 106](https://www.gov.il/BlobFolder/service/itc-106/en/IncomeTax_106-acc.pdf)

[אפיון המוצר ותצפית Ready Tax](https://chatgpt.com/library?file_id=libfile_423529db238c8191bf33d310a3537be1&account_id=personal)
