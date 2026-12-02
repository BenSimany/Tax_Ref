/**
 * The exports (spec 8.1).
 *
 * The official PDF is not fillable, so the deliverable is a copy-out sheet
 * ordered the way the printed form reads, a local JSON export, and the evidence
 * list. Nothing is submitted from here.
 */
import { formatShekels, isBlocked, toExactString, type Agorot } from "@tax/core-model";
import { codesInFormOrder, fieldFor, type FieldCatalog } from "@tax/field-catalog";
import type { Draft } from "./draft.js";

export type CopySheetRow = {
  code: string;
  section: string;
  sectionTitle: string;
  formLine: number | null;
  label: string;
  role: "registered" | "partner" | "household";
  /** Exact amount, e.g. "120000.00". Empty when there is nothing to copy. */
  value: string;
  /** What the user sees, e.g. "120,000 ש״ח" or a status in Hebrew. */
  display: string;
  state: string;
  note: string;
};

const STATE_LABELS: Readonly<Record<string, string>> = {
  missing: "חסר",
  pending: "ממתין לבדיקה",
  conflict: "ערכים סותרים",
  irrelevant: "לא רלוונטי",
  approved: "מאושר",
};

/**
 * The copy-out sheet: every code the draft knows about, in form order.
 *
 * Codes with nothing to copy are kept rather than hidden, because a missing
 * value is information the user needs before they transcribe anything.
 */
export function copySheet(draft: Draft, catalog: FieldCatalog, options: { onlyWithValues?: boolean } = {}): CopySheetRow[] {
  const byCode = new Map(draft.form135.map((v) => [v.code, v]));
  const rows: CopySheetRow[] = [];

  for (const code of codesInFormOrder(catalog)) {
    const derived = byCode.get(code);
    if (!derived) continue;
    const field = fieldFor(catalog, code);
    const hasValue = derived.state === "approved" && derived.amount !== null;
    if (options.onlyWithValues && !hasValue) continue;
    rows.push({
      code,
      section: field.section,
      sectionTitle: field.sectionTitle,
      formLine: field.formLine,
      label: field.label,
      role: field.role,
      value: hasValue ? toExactString(derived.amount as Agorot) : "",
      display: hasValue ? formatShekels(derived.amount as Agorot) : (STATE_LABELS[derived.state] ?? derived.state),
      state: derived.state,
      note: field.note,
    });
  }
  return rows;
}

/** The copy-out sheet as plain text, for printing. */
export function copySheetText(draft: Draft, catalog: FieldCatalog): string {
  const rows = copySheet(draft, catalog);
  const lines: string[] = [
    `דף העתקה לטופס 135 לשנת המס ${draft.taxYear}`,
    `הופק מתוך נתונים מאושרים. יש לאמת כל שדה במסך השידור לפני העתקה.`,
    "",
  ];
  let section = "";
  for (const row of rows) {
    if (row.sectionTitle !== section) {
      section = row.sectionTitle;
      lines.push("", section, "-".repeat(section.length));
    }
    lines.push(`${row.code}  ${row.label}  ${row.display}`);
  }
  if (draft.blockingRequirements.length > 0) {
    lines.push("", "מסמכים חסרים:");
    for (const requirement of draft.blockingRequirements) lines.push(`  - ${requirement.label}`);
  }
  if (isBlocked(draft.estimate)) {
    lines.push("", "האומדן חסום:");
    for (const reason of draft.estimateBlockedBecause) lines.push(`  - ${reason}`);
  }
  return lines.join("\n");
}

export type JsonExport = {
  exportVersion: 1;
  taxYear: number;
  ruleVersion: string;
  mappingVersion: string;
  generatedAt: string;
  /** Codes and their approved amounts, as exact strings in shekels. */
  values: { code: string; label: string; amount: string }[];
  /** The same for the simulator configuration. */
  simulatorValues: { code: string; label: string; amount: string }[];
  missingDocuments: string[];
  estimate:
    | { status: "blocked"; reasons: string[] }
    | {
        status: "computed";
        taxableIncome: string;
        grossTax: string;
        creditPointsValue: string;
        taxAfterCredits: string;
        withheld: string;
        balance: string;
        direction: "refund" | "payment" | "nil";
      };
  warnings: string[];
};

/**
 * The local JSON export. Amounts are exact decimal strings, never floats, so a
 * value cannot drift between the export and the sheet.
 */
export function jsonExport(
  draft: Draft,
  catalog: FieldCatalog,
  meta: { ruleVersion: string; mappingVersion: string; generatedAt: string },
): JsonExport {
  const pick = (values: Draft["form135"]) =>
    values
      .filter((v) => v.state === "approved" && v.amount !== null)
      .map((v) => ({
        code: v.code,
        label: fieldFor(catalog, v.code).label,
        amount: toExactString(v.amount as Agorot),
      }));

  const warnings: string[] = [];
  if (draft.eligibility.screening !== "eligible") {
    warnings.push(
      draft.eligibility.screening === "blocked"
        ? `התיק אינו מתאים לטופס 135. הטופס החלופי: ${draft.eligibility.alternatives.join(", ")}`
        : "בדיקת ההתאמה לטופס 135 טרם הושלמה",
    );
  }
  if (!isBlocked(draft.estimate) && draft.estimate.value.direction === "payment") {
    warnings.push(
      "האומדן מצביע על יתרה לתשלום ולא על החזר. הגשת הדוח עלולה ליצור חוב. ההחלטה בידיך.",
    );
  }
  if (!isBlocked(draft.estimate) && draft.estimate.value.displayRoundingUnverified) {
    warnings.push("אחד הסכומים נופל על חצי שקל, ועיגול התצוגה במקרה הזה טרם אומת מול הסימולטור.");
  }
  warnings.push("יתרת המס להחזר או לתשלום צמודה ונושאת ריבית מתום שנת המס.");

  return {
    exportVersion: 1,
    taxYear: draft.taxYear,
    ruleVersion: meta.ruleVersion,
    mappingVersion: meta.mappingVersion,
    generatedAt: meta.generatedAt,
    values: pick(draft.form135),
    simulatorValues: pick(draft.simulator),
    missingDocuments: draft.blockingRequirements.map((r) => r.label),
    estimate: isBlocked(draft.estimate)
      ? { status: "blocked", reasons: draft.estimateBlockedBecause }
      : {
          status: "computed",
          taxableIncome: toExactString(draft.estimate.value.taxableIncome),
          grossTax: toExactString(draft.estimate.value.grossTax),
          creditPointsValue: toExactString(draft.estimate.value.creditPointsValue),
          taxAfterCredits: toExactString(draft.estimate.value.taxAfterCredits),
          withheld: toExactString(draft.estimate.value.withheld),
          balance: toExactString(draft.estimate.value.balance),
          direction: draft.estimate.value.direction,
        },
    warnings,
  };
}

export type EvidenceRow = {
  code: string;
  label: string;
  amount: string;
  candidateIds: string[];
};

/** Which approved values stand behind each code, so every sum is traceable. */
export function evidenceList(draft: Draft, catalog: FieldCatalog): EvidenceRow[] {
  return draft.form135
    .filter((v) => v.candidateIds.length > 0)
    .map((v) => ({
      code: v.code,
      label: fieldFor(catalog, v.code).label,
      amount: v.amount === null ? "" : toExactString(v.amount),
      candidateIds: v.candidateIds,
    }));
}

/** The documents to attach, grouped for the submission screen. */
export function attachmentList(draft: Draft): { label: string; status: string; documentIds: string[] }[] {
  return draft.requirements.map((r) => ({
    label: r.label,
    status: r.status,
    documentIds: r.satisfiedBy,
  }));
}
