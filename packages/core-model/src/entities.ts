/**
 * The domain entities of spec 3.1, as zod schemas.
 *
 * One source of truth: the TypeScript types are inferred from the schemas, so
 * validation and typing can never drift apart (spec 2.3).
 */
import { z } from "zod";
import type { Agorot } from "./money.js";
import { CANDIDATE_STATES, DOCUMENT_STATES } from "./states.js";

/** Agorot crossing a boundary. Accepts bigint, and an integer string from JSON. */
export const zAgorot = z
  .union([z.bigint(), z.string().regex(/^-?\d+$/)])
  .transform((v) => (typeof v === "bigint" ? v : BigInt(v)) as Agorot);

export const zId = z.string().min(1).max(64);
export const zTaxYear = z.number().int().min(2015).max(2035);

export const ROLES = ["registered", "partner"] as const;
export const zRole = z.enum(ROLES);
export type Role = (typeof ROLES)[number];

export const DOCUMENT_KINDS = [
  "form106",
  "form867",
  "socialInsurance",
  "form1312A",
  "form119",
  "form134",
  "form161",
  "form116A",
  "form116D",
  "form127",
  "form1322",
  "bankProof",
  "donationReceipt",
  "lifeInsuranceCert",
  "pensionContributionCert",
  "studyFundCert",
  "serviceDischargeProof",
  "immigrationCert",
  "returningResidentCert",
  "disabilityApproval",
  "blindCert",
  "courtDivorceRuling",
  "maternityCert",
  "pensionClearingHouseReport",
  "other",
] as const;
export const zDocumentKind = z.enum(DOCUMENT_KINDS);
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Hebrew labels for the document kinds, kept out of the logic (spec 2.3). */
export const DOCUMENT_KIND_LABELS: Readonly<Record<DocumentKind, string>> = {
  form106: "טופס 106 ממעסיק או ממשלם",
  form867: "טופס 867 מהבנק או ממשלם",
  socialInsurance: "אישור מהמוסד לביטוח לאומי",
  form1312A: "אישור תושבות ביישוב, טופס 1312א",
  form119: "טופס 119, סיום לימודים",
  form134: "טופס 134, הפרשות עודפות ואובדן כושר עבודה",
  form161: "טופס 161, מענק פרישה",
  form116A: "טופס 116א, בקשה לזיכוי בגין קרוב עם מוגבלות",
  form116D: "טופס 116ד, דחיית נקודת זיכוי בגין ילד שנולד",
  form127: "טופס 127, תעודה רפואית",
  form1322: "טופס 1322, נספח ג לרווח הון",
  bankProof: "אסמכתה לחשבון בנק, צילום המחאה או אישור בנק",
  donationReceipt: "קבלה על תרומה לפי סעיף 46",
  lifeInsuranceCert: "אישור תשלומים לביטוח חיים",
  pensionContributionCert: "אישור הפקדות לקופת גמל לקצבה",
  studyFundCert: "אישור הפקדות לקרן השתלמות",
  serviceDischargeProof: "תעודת שחרור או אישור תום שירות",
  immigrationCert: "תעודת עולה",
  returningResidentCert: "תעודת תושב חוזר מוטב",
  disabilityApproval: "אישור פקיד שומה לנכות 100%",
  blindCert: "תעודת עיוור",
  courtDivorceRuling: "פסק דין או קביעה שיפוטית בדבר גירושין ומזונות",
  maternityCert: "אישור ביטוח לאומי על דמי לידה או שמירת היריון",
  pensionClearingHouseReport: "דוח מסלקה פנסיונית",
  other: "מסמך אחר",
};

export const zEvidence = z.object({
  documentId: zId,
  /** 1-based, like the printed page numbers. */
  page: z.number().int().min(1),
  /** Normalised to the page, origin top-left. null when the position is unknown. */
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  label: z.string(),
  raw: z.string(),
  /** The code as read off the document, e.g. the section number in form 106. */
  sourceCode: z.string().nullable(),
  /** Which year column of form 106 the value sits in. "unknown" never auto-approves. */
  column: z.enum(["current", "prior", "unknown"]),
});
export type Evidence = z.infer<typeof zEvidence>;

export const zTaxCase = z.object({
  id: zId,
  taxYear: zTaxYear,
  ruleVersion: z.string().min(1),
  mappingVersion: z.string().min(1),
  revision: z.number().int().min(0),
  reportScope: z.enum(["joint", "selfOnly", "unknown"]),
  computationType: z.enum(["separate", "joint", "undecided"]),
  screening: z.enum(["pending", "blocked", "eligible"]),
});
export type TaxCase = z.infer<typeof zTaxCase>;

export const zPerson = z.object({
  id: zId,
  caseId: zId,
  role: zRole,
  birthYear: z.number().int().min(1900).max(2035).nullable(),
  birthMonth: z.number().int().min(1).max(12).nullable(),
  /** Needed for the resident credit point: 2.25 for a man, 2.75 for a woman. */
  sex: z.enum(["male", "female"]).nullable(),
  residency: z.enum(["resident", "nonResident", "unknown"]),
});
export type Person = z.infer<typeof zPerson>;

export const zChild = z.object({
  id: zId,
  caseId: zId,
  birthYear: z.number().int().min(1990).max(2035),
  birthMonth: z.number().int().min(1).max(12).nullable(),
  /** Which column of the form's children table this child falls in. */
  custody: z.enum(["column1", "column2"]),
  attributedTo: zId,
  hasDisability: z.boolean(),
  /** Field 022: a child with no second parent on the population registry. */
  singleParentNoSecondParent: z.boolean(),
  /** Fields 361/362: the mother deferred one point from the birth year. */
  deferredPointFromBirthYear: z.boolean(),
});
export type Child = z.infer<typeof zChild>;

export const zSourceDocument = z.object({
  id: zId,
  caseId: zId,
  personId: zId.nullable(),
  taxYear: zTaxYear.nullable(),
  kind: zDocumentKind,
  state: z.enum(DOCUMENT_STATES),
  /** Content hash. Identical digest in one case means the same file (spec 5.5). */
  digest: z.string().min(16),
  issuerId: z.string().nullable(),
  replacesId: zId.nullable(),
  storedBlobRef: z.string().min(1),
});
export type SourceDocument = z.infer<typeof zSourceDocument>;

export const zCandidate = z.object({
  id: zId,
  caseId: zId,
  personId: zId,
  /** A logical key, never a form code. The catalog maps keys to codes. */
  fieldKey: z.string().min(1),
  amount: zAgorot,
  state: z.enum(CANDIDATE_STATES),
  evidence: zEvidence.nullable(),
  origin: z.enum(["codeAnchored", "template", "ocr", "manual"]),
  confidence: z.enum(["matched", "ambiguous", "manual"]),
});
export type Candidate = z.infer<typeof zCandidate>;

const zIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

export const zResidencePeriod = z.object({
  id: zId,
  personId: zId,
  localityId: z.string().min(1),
  from: zIsoDate,
  /** null means residence is ongoing. */
  to: zIsoDate.nullable(),
  evidenceDocumentIds: z.array(zId),
});
export type ResidencePeriod = z.infer<typeof zResidencePeriod>;

export const zAuditEvent = z.object({
  caseId: zId,
  revision: z.number().int().min(0),
  timestamp: z.string().datetime(),
  actor: z.enum(["localUser", "system"]),
  action: z.string().min(1),
  entityId: zId,
  previousState: z.string().nullable(),
  nextState: z.string().nullable(),
});
export type AuditEvent = z.infer<typeof zAuditEvent>;

/** Derived, never stored (spec 3.1). */
export type TargetValue = {
  code: string;
  state: import("./states.js").FieldState;
  amount: Agorot | null;
  candidateIds: string[];
};
