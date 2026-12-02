/**
 * The Electron main process (spec 9).
 *
 * Everything that touches the database, the rules or a document runs here. The
 * renderer gets results over a narrow IPC surface and nothing else: no Node, no
 * filesystem, no database handle, no outgoing connections.
 */
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCUMENT_KINDS, type DocumentKind } from "@tax/core-model";
import { openSession, yearAvailability, type Session } from "@tax/usecases";
import { CHANNELS, canShareAnswer, type Invocation, type InvocationResult } from "../shared/ipc.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const RENDERER = join(HERE, "..", "renderer");

/** Only these origins may ever be loaded. Everything else is refused. */
const ALLOWED_FILE_ROOT = RENDERER;

/** Government pages the user may open deliberately, in their own browser. */
const EXTERNAL_LINKS = new Set([
  "https://www.gov.il/he/service/itc135",
  "https://secapp.taxes.gov.il/shSimulatorMas",
  "https://www.gov.il/he/service/itc1312",
  "https://www.gov.il/he/service/itc119",
]);

/**
 * Everything crossing IPC is validated here before it reaches a command.
 * The renderer is sandboxed, but it is still the outside of this process.
 */
function asDocumentKind(value: unknown): DocumentKind {
  if (typeof value === "string" && (DOCUMENT_KINDS as readonly string[]).includes(value)) {
    return value as DocumentKind;
  }
  throw new Error(`סוג מסמך לא מוכר: ${String(value)}`);
}

/** An answer value: a primitive, a list of strings, or a record of them. */
function asAnswerValue(value: unknown): Parameters<Session["updateAnswer"]>[1]["value"] {
  const ok = (v: unknown): boolean =>
    v === null ||
    typeof v === "string" ||
    typeof v === "number" ||
    typeof v === "boolean" ||
    (Array.isArray(v) && v.every(ok)) ||
    (typeof v === "object" && v !== null && Object.values(v).every(ok));
  if (!ok(value)) throw new Error("תשובה בפורמט שאינו נתמך");
  return value as Parameters<Session["updateAnswer"]>[1]["value"];
}

function asAmountAgorot(value: unknown): bigint {
  if (typeof value !== "string" || !/^-?\d+$/.test(value)) {
    throw new Error("סכום חייב להיות מספר שלם של אגורות");
  }
  return BigInt(value);
}

let session: Session | null = null;
const sessionsByYear = new Map<number, Session>();
type YearCase = { taxYear: number; caseId: string; personId: string };
type YearGroup = {
  cases: YearCase[];
  shared: Record<string, ReturnType<Session["answers"]>[string]>;
};
const groupsByCase = new Map<string, YearGroup>();
let window: BrowserWindow | null = null;

function dataPaths() {
  return {
    taxDataRoot: join(ROOT, "data", "tax"),
    questionnaireRoot: join(ROOT, "data", "questionnaire"),
    databasePath: join(app.getPath("userData"), "tax-ref.db"),
  };
}

function sessionFor(taxYear: number): Session {
  const existing = sessionsByYear.get(taxYear);
  if (existing) return existing;
  const opened = openSession({ taxYear, paths: dataPaths() });
  sessionsByYear.set(taxYear, opened);
  return opened;
}

function requireSession(): Session {
  if (!session) throw new Error("לא נפתחה שנת מס");
  return session;
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: "הכנת החזר מס",
    webPreferences: {
      preload: join(HERE, "..", "preload", "preload.cjs"),
      // The renderer is a document, not a program with privileges.
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      // No remote content, so no remote code and no fonts fetched.
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  // Nothing may navigate the window away from the packaged renderer, and nothing
  // may open a new window. A government link goes to the external browser only
  // after the user clicks it (spec 9).
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://") || !fileURLToPath(url).startsWith(ALLOWED_FILE_ROOT)) {
      event.preventDefault();
    }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL_LINKS.has(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  void window.loadFile(join(RENDERER, "index.html"));
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => {
    window = null;
  });
}

/** Blocks every network request the renderer could make. */
function lockDownNetwork(): void {
  const { session: electronSession } = window?.webContents ?? {};
  electronSession?.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith("file://") || details.url.startsWith("devtools://");
    callback({ cancel: !allowed });
  });
}

/**
 * The IPC surface. One channel, a tagged union of invocations, so adding a
 * command cannot widen the surface by accident.
 */
async function handle(invocation: Invocation): Promise<unknown> {
  switch (invocation.kind) {
    case "years":
      return yearAvailability(dataPaths().taxDataRoot);
    case "pensionExemption": {
      const result = requireSession().pensionExemption(invocation.caseId);
      return result.kind === "blocked"
        ? { kind: "blocked", reason: result.reason, needs: result.needs, note: result.note }
        : {
            kind: "computed",
            exempt: result.value.exempt.toString(),
            taxable: result.value.taxable.toString(),
            ceilingForMonths: result.value.ceilingForMonths.toString(),
          };
    }
    case "retirementGrant": {
      const result = requireSession().retirementGrant(invocation.caseId);
      return result.kind === "blocked"
        ? { kind: "blocked", reason: result.reason, needs: result.needs, note: result.note }
        : {
            kind: "computed",
            exempt: result.value.exempt.toString(),
            taxable: result.value.taxable.toString(),
            perYear: result.value.exemptPerYearOfWork.toString(),
          };
    }
    case "deathGrant": {
      const result = requireSession().deathGrant(invocation.caseId);
      return result.kind === "blocked"
        ? { kind: "blocked", reason: result.reason, needs: result.needs, note: result.note }
        : {
            kind: "computed",
            exempt: result.value.exempt.toString(),
            taxable: result.value.taxable.toString(),
            perYear: result.value.exemptPerYearOfWork.toString(),
            maxRateBps: result.value.maxRateBps,
            requiredForm: result.value.requiredForm,
            alternativeRoutes: [...result.value.alternativeRoutes],
            trace: result.trace.map((t) => ({ label: t.label, detail: t.detail })),
          };
    }
    case "searchSettlements":
      return requireSession()
        .searchSettlements(String(invocation.query))
        .map((row) => ({
          name: row.name,
          discountBps: row.discountBps,
          incomeCeiling: row.incomeCeiling === null ? null : row.incomeCeiling.toString(),
          symbol: row.symbol,
          ceilingCode: row.ceilingCode,
          effectiveFrom: row.effectiveFrom,
          splitPeriod: row.splitPeriod,
          appendix: row.appendix,
        }));
    case "openYear": {
      session = sessionFor(invocation.taxYear);
      return { taxYear: session.taxYear, ruleVersion: session.ruleVersion, mappingVersion: session.mappingVersion };
    }
    case "questionnaire":
      return requireSession().graph;
    case "createCase":
      return requireSession().createCase({ reportScope: invocation.reportScope });
    case "createYearGroup": {
      const taxYears = [...new Set(invocation.taxYears)];
      const usable = new Set(yearAvailability(dataPaths().taxDataRoot).filter((year) => year.usable).map((year) => year.taxYear));
      if (taxYears.length === 0 || taxYears.some((year) => !usable.has(year))) {
        throw new Error("יש לבחור לפחות שנת מס זמינה אחת.");
      }
      if (invocation.reportScope !== "joint" && invocation.reportScope !== "selfOnly") {
        throw new Error("יש לבחור על מי מדווחים.");
      }
      const sessions = taxYears.map(sessionFor);
      const group: YearGroup = { cases: [], shared: {} };
      for (const current of sessions) {
        const { value } = current.createCase({ reportScope: invocation.reportScope, sharedAnswers: group.shared });
        group.cases.push({ taxYear: current.taxYear, ...value });
      }
      for (const entry of group.cases) groupsByCase.set(entry.caseId, group);
      return group.cases;
    }
    case "answers":
      return requireSession().answerState(invocation.caseId);
    case "updateAnswer": {
      const current = requireSession();
      const { caseId, question, scope } = invocation;
      if (scope === undefined || scope === "year") {
        const result = current.updateAnswer(caseId, { question, value: asAnswerValue(invocation.value) });
        return { staleAnswers: result.value.staleAnswers };
      }
      const group = groupsByCase.get(caseId);
      const definition = current.graph.questions.find((entry) => entry.key === question);
      if (!group || !definition || !canShareAnswer(definition)) {
        throw new Error("לא ניתן לשתף את התשובה לשאלה זו.");
      }
      current.answerState(caseId);
      if (scope === "inherit") return { staleAnswers: current.useSharedAnswer(caseId, question) };
      if (scope !== "all") throw new Error("היקף תשובה לא מוכר.");

      const value = asAnswerValue(invocation.value);
      const snapshots = group.cases.map((entry) => {
        const annualSession = sessionFor(entry.taxYear);
        return { annualSession, caseId: entry.caseId, before: annualSession.answers(entry.caseId) };
      });
      // When editing the shared value from a year with an override, keep that override.
      if (value === null) delete group.shared[question];
      else group.shared[question] = value;
      return {
        staleAnswers: snapshots.flatMap((entry) => entry.annualSession.sharedAnswersChanged(entry.caseId, entry.before)),
      };
    }
    case "draft":
      return serialiseDraft(requireSession().draft(invocation.caseId));
    case "enterValue": {
      const result = requireSession().enterValueManually(invocation.caseId, {
        personId: invocation.personId,
        role: invocation.role,
        fieldKey: invocation.fieldKey,
        amount: asAmountAgorot(invocation.amountAgorot),
      });
      return { candidateId: result.value.candidateId, revision: result.revision };
    }
    case "reviewValue":
      return requireSession().reviewValue(invocation.caseId, {
        candidateId: invocation.candidateId,
        decision: invocation.decision,
        expectedRevision: invocation.expectedRevision,
      });
    case "recordDocumentOnHand":
      return requireSession().recordDocumentOnHand(invocation.caseId, {
        kind: asDocumentKind(invocation.documentKind),
        personId: invocation.personId,
        documentTaxYear: invocation.documentTaxYear,
        issuerId: invocation.issuerId,
      });
    case "importDocument": {
      const current = requireSession();
      // The file is chosen by the user in a native dialog; the renderer never
      // names a path and never sees the bytes.
      const picked = await dialog.showOpenDialog(window!, {
        title: "בחירת מסמך",
        filters: [{ name: "PDF", extensions: ["pdf"] }],
        properties: ["openFile"],
      });
      if (picked.canceled || picked.filePaths.length === 0) return { cancelled: true };
      const path = picked.filePaths[0]!;
      const bytes = readFileSync(path);
      const result = await current.importDocument(invocation.caseId, {
        bytes,
        kind: asDocumentKind(invocation.documentKind),
        personId: invocation.personId,
        documentTaxYear: invocation.documentTaxYear,
        issuerId: invocation.issuerId,
        storedBlobRef: sealBlobRef(path),
      });
      return {
        cancelled: false,
        documentId: result.value.documentId,
        alreadyPresent: result.value.alreadyPresent,
        extractability: result.value.extractability,
        readyForApproval: result.value.readyForApproval.map(serialiseExtracted),
        needsDecision: result.value.needsDecision.map(serialiseExtracted),
      };
    }
    case "copySheet":
      return requireSession().copySheet(invocation.caseId);
    case "exportDraft": {
      const exported = requireSession().jsonExport(invocation.caseId);
      const text = requireSession().copySheetText(invocation.caseId);
      const target = await dialog.showSaveDialog(window!, {
        title: "שמירת הטיוטה",
        defaultPath: `tax-ref-${exported.taxYear}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (target.canceled || !target.filePath) return { cancelled: true };
      writeFileSync(target.filePath, JSON.stringify(exported, null, 2), "utf8");
      writeFileSync(target.filePath.replace(/\.json$/, ".txt"), text, "utf8");
      return { cancelled: false, path: target.filePath };
    }
    case "openGovernmentLink": {
      if (!EXTERNAL_LINKS.has(invocation.url)) throw new Error("קישור חיצוני שאינו ברשימה המותרת");
      await shell.openExternal(invocation.url);
      return { opened: true };
    }
    case "auditTrail":
      return requireSession().auditTrail(invocation.caseId);
  }
}

/** Wraps the file path so it is never stored in the clear. */
function sealBlobRef(path: string): string {
  if (!safeStorage.isEncryptionAvailable()) return `plain:${path}`;
  return `sealed:${safeStorage.encryptString(path).toString("base64")}`;
}

/** bigint does not survive IPC, so amounts cross as exact decimal strings. */
function serialiseDraft(draft: ReturnType<Session["draft"]>) {
  const value = (v: { amount: bigint | null }) => (v.amount === null ? null : v.amount.toString());
  return {
    ...draft,
    form135: draft.form135.map((v) => ({ ...v, amount: value(v) })),
    simulator: draft.simulator.map((v) => ({ ...v, amount: value(v) })),
    estimate:
      draft.estimate.kind === "blocked"
        ? draft.estimate
        : {
            kind: "computed" as const,
            value: {
              ...Object.fromEntries(
                Object.entries(draft.estimate.value).map(([k, v]) => [
                  k,
                  typeof v === "bigint" ? v.toString() : v,
                ]),
              ),
              // The per-spouse rows hold amounts of their own, which the
              // shallow pass above would have left as bigints.
              people: draft.estimate.value.people.map((person) => ({
                ...Object.fromEntries(
                  Object.entries(person).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]),
                ),
              })),
            },
            trace: draft.estimate.trace.map((t) => ({ ...t, amount: t.amount === null ? null : t.amount.toString() })),
          },
  };
}

function serialiseExtracted(value: { amount: bigint }) {
  return { ...value, amount: value.amount.toString() };
}

app.whenReady().then(() => {
  createWindow();
  lockDownNetwork();

  ipcMain.handle(CHANNELS.invoke, async (_event, invocation: Invocation): Promise<InvocationResult> => {
    try {
      return { ok: true, value: await handle(invocation) };
    } catch (error) {
      // The message is shown to the user, so it is Hebrew where we wrote it and
      // never a stack trace.
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

// No second instance, so two windows cannot write the same database.
if (!app.requestSingleInstanceLock()) app.quit();
