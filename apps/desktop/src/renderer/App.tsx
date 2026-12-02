/**
 * The screens (product spec, section "זרימת מסכים").
 *
 * Every component here renders what the application layer returned. There is no
 * `if` on a tax rule, no amount arithmetic and no field code typed in by hand.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canShareAnswer, type AnswerScope, type ReportScope } from "../shared/ipc.js";
import { api, formatAgorot, type AnswerState, type YearCase, type CopySheetRow, type DeathGrantView, type DraftView, type Question, type Questionnaire, type YearAvailability, type Settlement, type PensionExemptionView, type RetirementGrantView } from "./api.js";

type Screen = "start" | "screening" | "questionnaire" | "documents" | "review" | "result";

const SCREEN_TITLES: Record<Screen, string> = {
  start: "התחלה",
  screening: "בדיקת התאמה",
  questionnaire: "שאלון",
  documents: "מסמכים",
  review: "בקרת נתונים",
  result: "תוצאה והכנת הגשה",
};

const STATE_LABELS: Record<string, string> = {
  missing: "חסר",
  pending: "ממתין לבדיקה",
  conflict: "ערכים סותרים",
  irrelevant: "לא רלוונטי",
  approved: "מאושר",
};

const REQUIREMENT_LABELS: Record<string, string> = {
  missing: "חסר",
  attached: "מאושר",
  needsReview: "ממתין לבדיקה",
  superseded: "הוחלף, נדרש מסמך עדכני",
};

type AnswerHandler = (question: string, value: unknown, scope: AnswerScope) => void;

export function App() {
  const [screen, setScreen] = useState<Screen>("start");
  const [error, setError] = useState<string | null>(null);
  const [graph, setGraph] = useState<Questionnaire | null>(null);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [personId, setPersonId] = useState<string | null>(null);
  const [answerState, setAnswerState] = useState<AnswerState | null>(null);
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const [cases, setCases] = useState<YearCase[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<DraftView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [years, setYears] = useState<YearAvailability[] | null>(null);
  const [taxYear, setTaxYear] = useState<number | null>(null);

  const refresh = useCallback(
    async (id: string) => {
      const [nextDraft, nextAnswers] = await Promise.all([api.draft(id), api.answers(id)]);
      setDraft(nextDraft);
      setAnswerState(nextAnswers);
    },
    [],
  );

  const guard = useCallback(async (body: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await body();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  // Which years this build has verified data for is a question for the main
  // process, not a constant here: a year is offered only when its rule pack,
  // field catalog and target map are all present.
  useEffect(() => {
    void guard(async () => {
      const available = await api.years();
      setYears(available);
      const usable = available.filter((y) => y.usable).map((y) => y.taxYear);
      if (usable.length > 0) setSelectedYears([Math.max(...usable)]);
    });
  }, [guard]);

  const activate = useCallback(async (entry: YearCase) => {
    const previousYear = taxYear;
    await api.openYear(entry.taxYear);
    try {
      const nextGraph = await api.questionnaire();
      await refresh(entry.caseId);
      setGraph(nextGraph);
      setTaxYear(entry.taxYear);
      setCaseId(entry.caseId);
      setPersonId(entry.personId);
    } catch (cause) {
      if (previousYear !== null) await api.openYear(previousYear);
      throw cause;
    }
  }, [refresh, taxYear]);

  const start = (reportScope: ReportScope) => guard(async () => {
    const created = await api.createYearGroup([...selectedYears].sort((a, b) => b - a), reportScope);
    const first = created[0];
    if (!first) return;
    await activate(first);
    setCases(created);
    setScreen("screening");
  });

  const answer = useCallback(
    (question: string, value: unknown, scope: AnswerScope) =>
      guard(async () => {
        if (!caseId) return;
        const result = await api.updateAnswer(caseId, question, value, scope);
        if (result.staleAnswers.length > 0) {
          setNotice(
            `שינוי התשובה החזיר ${result.staleAnswers.length} שאלות לבדיקה, והתשובות שלהן הוסרו מהטיוטה.`,
          );
        }
        await refresh(caseId);
      }),
    [caseId, guard, refresh],
  );

  if (screen === "start" || !graph || !caseId || !personId || !draft || !answerState) {
    return (
      <Shell screen="start" taxYear={null} busy={busy} error={error} notice={notice} onDismiss={() => setNotice(null)}>
        <StartScreen
          years={years}
          selectedYears={selectedYears}
          onToggleYear={(year) => setSelectedYears((selected) =>
            selected.includes(year) ? selected.filter((entry) => entry !== year) : [...selected, year],
          )}
          onStart={start}
        />
      </Shell>
    );
  }

  const { answers } = answerState;
  const questions = { graph, answerState, multiYear: cases.length > 1, onAnswer: answer };

  return (
    <Shell
      key={caseId}
      screen={screen}
      taxYear={draft.taxYear}
      busy={busy}
      cases={cases}
      onSwitchYear={(entry) => void guard(async () => {
        await activate(entry);
        setNotice(null);
      })}
      error={error}
      notice={notice}
      onDismiss={() => setNotice(null)}
      onNavigate={setScreen}
      draft={draft}
    >
      {screen === "screening" && (
        <ScreeningScreen {...questions} draft={draft} onNext={() => setScreen("questionnaire")} />
      )}
      {screen === "questionnaire" && (
        <QuestionnaireScreen {...questions} onNext={() => setScreen("documents")} />
      )}
      {screen === "documents" && (
        <DocumentsScreen
          draft={draft}
          onImport={(kind) =>
            guard(async () => {
              const result = await api.importDocument({
                caseId,
                documentKind: kind,
                personId,
                documentTaxYear: draft.taxYear,
                issuerId: null,
              });
              if (result.cancelled) return;
              if (result.alreadyPresent) setNotice("הקובץ הזה כבר קיים בתיק, ולא נוסף שוב.");
              else if (result.extractability === "scan") {
                setNotice("למסמך אין שכבת טקסט. אין OCR בגרסה הזו, ולכן יש להזין את הנתונים ידנית לצד התצוגה.");
              } else {
                const ready = result.readyForApproval?.length ?? 0;
                const decide = result.needsDecision?.length ?? 0;
                setNotice(`נקראו ${ready} ערכים לאישור ו-${decide} ערכים שדורשים הכרעה. אין אישור אוטומטי.`);
              }
              await refresh(caseId);
            })
          }
          onRecordOnHand={(kind) =>
            guard(async () => {
              await api.recordDocumentOnHand({
                caseId,
                documentKind: kind,
                personId,
                documentTaxYear: draft.taxYear,
                issuerId: null,
              });
              await refresh(caseId);
            })
          }
          onNext={() => setScreen("review")}
        />
      )}
      {screen === "review" && (
        <ReviewScreen
          draft={draft}
          caseId={caseId}
          showSettlementLookup={answers["settlement.any"] === "yes"}
          showPensionExemption={answers["pension.received"] === "yes"}
          showRetirementGrant={
            answers["retirement.any"] === "yes" && answers["retirement.onDeath"] !== "yes"
          }
          showDeathGrant={
            answers["retirement.any"] === "yes" && answers["retirement.onDeath"] === "yes"
          }
          onEnterValue={(fieldKey, role, amountAgorot) =>
            guard(async () => {
              const entered = await api.enterValue({ caseId, personId, role, fieldKey, amountAgorot });
              await api.reviewValue({
                caseId,
                candidateId: entered.candidateId,
                decision: "approved",
                expectedRevision: entered.revision,
              });
              await refresh(caseId);
            })
          }
          onNext={() => setScreen("result")}
        />
      )}
      {screen === "result" && (
        <ResultScreen
          draft={draft}
          onExport={() =>
            guard(async () => {
              const result = await api.exportDraft(caseId);
              if (!result.cancelled) setNotice(`הטיוטה נשמרה. דף ההעתקה נשמר לצידה כקובץ טקסט.`);
            })
          }
          onLoadSheet={() => api.copySheet(caseId)}
          onOpenLink={(url) => guard(async () => void (await api.openGovernmentLink(url)))}
        />
      )}
    </Shell>
  );
}

function Shell(props: {
  screen: Screen;
  taxYear: number | null;
  error: string | null;
  notice: string | null;
  draft?: DraftView;
  busy: boolean;
  cases?: YearCase[];
  onSwitchYear?: (entry: YearCase) => void;
  children: React.ReactNode;
  onDismiss: () => void;
  onNavigate?: (screen: Screen) => void;
}) {
  const order: Screen[] = ["screening", "questionnaire", "documents", "review", "result"];
  return (
    <div className="shell" dir="rtl" lang="he">
      <header>
        <h1>{props.taxYear === null ? "הכנת החזר מס" : `הכנת החזר מס, שנת המס ${props.taxYear}`}</h1>
        {props.cases && props.cases.length > 1 && (
          <nav aria-label="שנות המס">
            {props.cases.map((entry) => (
              <button
                key={entry.taxYear}
                type="button"
                className={entry.taxYear === props.taxYear ? "tab current" : "tab"}
                aria-current={entry.taxYear === props.taxYear ? "true" : undefined}
                disabled={props.busy || entry.taxYear === props.taxYear}
                onClick={() => props.onSwitchYear?.(entry)}
              >
                {entry.taxYear}
              </button>
            ))}
          </nav>
        )}
        {props.onNavigate && (
          <nav>
            {order.map((s) => (
              <button
                key={s}
                type="button"
                className={s === props.screen ? "tab current" : "tab"}
                disabled={props.busy}
                onClick={() => props.onNavigate?.(s)}
              >
                {SCREEN_TITLES[s]}
              </button>
            ))}
          </nav>
        )}
      </header>

      {props.error && (
        <p className="banner error" role="alert">
          {props.error}
        </p>
      )}
      {props.notice && (
        <p className="banner notice">
          {props.notice}{" "}
          <button type="button" onClick={props.onDismiss}>
            הבנתי
          </button>
        </p>
      )}

      <main aria-busy={props.busy}>
        <fieldset disabled={props.busy} className="screen-content">
          {props.children}
        </fieldset>
      </main>

      <footer>
        <p>
          הכלי מכין טיוטה ואומדן. השידור נעשה בנפרד במערכת רשות המסים, ויש לאמת כל שדה במסך השידור לפני העתקה.
        </p>
      </footer>
    </div>
  );
}

function StartScreen(props: {
  years: YearAvailability[] | null;
  selectedYears: number[];
  onToggleYear: (taxYear: number) => void;
  onStart: (scope: ReportScope) => void;
}) {
  const usable = (props.years ?? []).filter((y) => y.usable).sort((a, b) => b.taxYear - a.taxYear);
  const blocked = (props.years ?? []).filter((y) => !y.usable);
  return (
    <section>
      <h2>התחלה</h2>
      <p>
        הכלי אוסף שאלון ומסמכים, מציג כל נתון מול המקור שלו, ומכין דף העתקה לטופס 135 ורשימת אסמכתאות. אומדן
        מוצג רק כאשר כל הכללים שהוא נסמך עליהם אומתו מול הסימולטור הרשמי.
      </p>
      <p>הנתונים נשמרים מקומית בלבד. אין הזדהות ממשלתית בתוך הכלי ואין שליחת מסמכים לשירות חוץ.</p>

      <h3>בחירת שנות מס</h3>
      <p>אפשר לבחור כמה שנים, למלא תשובות משותפות פעם אחת ולהכין דוח נפרד לכל שנה.</p>
      <div className="year-options" role="group" aria-label="בחירת שנות מס">
        {usable.map(({ taxYear }) => (
          <label key={taxYear} className="year-option">
            <input
              type="checkbox"
              checked={props.selectedYears.includes(taxYear)}
              onChange={() => props.onToggleYear(taxYear)}
            />
            {taxYear}
          </label>
        ))}
      </div>
      <p className="year-summary" aria-live="polite">
        {props.selectedYears.length > 0 ? (
          <>
            <strong>שנים שנבחרו</strong>{" "}
            <bdi>{usable.filter(({ taxYear }) => props.selectedYears.includes(taxYear)).map(({ taxYear }) => taxYear).join(", ")}</bdi>
          </>
        ) : "יש לסמן לפחות שנת מס אחת."}
      </p>
      {blocked.length > 0 && (
        <p className="note">
          שנים שאינן זמינות בבנייה הזו:{" "}
          {blocked.map((y) => `${y.taxYear} (חסר ${y.missing})`).join(", ")}
        </p>
      )}

      <div className="actions">
        <button type="button" disabled={props.selectedYears.length === 0} onClick={() => props.onStart("selfOnly")}>
          הכנסותיי בלבד
        </button>
        <button type="button" disabled={props.selectedYears.length === 0} onClick={() => props.onStart("joint")}>
          כולל הכנסות בן או בת זוג
        </button>
      </div>
    </section>
  );
}

type QuestionProps = {
  graph: Questionnaire;
  answerState: AnswerState;
  multiYear: boolean;
  onAnswer: AnswerHandler;
};

function SectionQuestions({ graph, sectionKey, answerState, multiYear, onAnswer }: QuestionProps & { sectionKey: string }) {
  const keys = new Set(graph.sections.find((section) => section.key === sectionKey)?.questions);
  const visible = new Set(answerState.visibleKeys);
  return graph.questions.filter((question) => keys.has(question.key) && visible.has(question.key)).map((question) => (
    <QuestionRow
      key={question.key}
      question={question}
      value={answerState.answers[question.key]}
      sharedValue={answerState.sharedAnswers[question.key]}
      local={answerState.localKeys.includes(question.key)}
      shareable={multiYear && canShareAnswer(question)}
      onAnswer={onAnswer}
    />
  ));
}

function ScreeningScreen(props: QuestionProps & { draft: DraftView; onNext: () => void }) {
  const { screening, blocks, alternatives } = props.draft.eligibility;

  return (
    <section>
      <h2>בדיקת התאמה לטופס 135</h2>
      <p>
        תשובה חיובית, או תשובה שאינה ידועה, עוצרת את המסלול ומציגה את הטופס החלופי. הטופס המקוצר אינו מתאים
        לבעל הכנסות מעסק, להכנסה מחו״ל, לבעל שליטה, לנאמנות, לחבר קיבוץ, לשבח חייב או לרווח הון שאינו מניירות
        ערך סחירים.
      </p>

      <SectionQuestions {...props} sectionKey="screening" />

      {screening === "blocked" && (
        <div className="banner error">
          <strong>התיק אינו מתאים לטופס 135.</strong>
          <ul>
            {blocks.map((block) => (
              <li key={block.questionKey}>
                {block.prompt} {block.becauseUnknown ? "(התשובה אינה ידועה, ולכן אין לסמן את התיק כמוכן)" : ""}
              </li>
            ))}
          </ul>
          <p>הטופס שיש להשתמש בו: {alternatives.join(", ")}</p>
        </div>
      )}
      {screening === "eligible" && <p className="banner ok">התיק מתאים לטופס 135 לפי התשובות עד כה.</p>}

      <div className="actions">
        <button type="button" onClick={props.onNext} disabled={screening === "pending"}>
          להמשך השאלון
        </button>
      </div>
    </section>
  );
}

function QuestionnaireScreen(props: QuestionProps & { onNext: () => void }) {
  const sections = props.graph.sections.filter((s) => s.key !== "screening");
  return (
    <section>
      <h2>שאלון</h2>
      {sections.map((section) => (
        <div key={section.key}>
          <h3>{section.title}</h3>
          <SectionQuestions {...props} sectionKey={section.key} />
        </div>
      ))}
      <div className="actions">
        <button type="button" onClick={props.onNext}>
          למסמכים
        </button>
      </div>
    </section>
  );
}

function QuestionRow({
  question,
  value,
  sharedValue,
  local,
  shareable,
  onAnswer,
}: {
  question: Question;
  value: unknown;
  sharedValue: unknown;
  local: boolean;
  shareable: boolean;
  onAnswer: AnswerHandler;
}) {
  const [selectedScope, setSelectedScope] = useState<"year" | "all" | null>(null);
  const defaultShared = question.key === "person.sex" || question.key === "person.birthDate";
  const scope = shareable ? selectedScope ?? (!local && (defaultShared || sharedValue !== undefined) ? "all" : "year") : "year";
  const displayed = scope === "all" ? sharedValue : value;
  const options = question.options ?? [];
  const describe = (answer: unknown) => {
    if (answer === undefined) return "ללא תשובה";
    const option = options.find((entry) => entry.value === answer);
    if (option) return option.label;
    if (question.kind === "yearMonth" && typeof answer === "object" && answer !== null) {
      const { month, year } = answer as { month: number; year: number };
      return `${String(month).padStart(2, "0")}/${year}`;
    }
    return String(answer);
  };
  const save = (next: unknown) => onAnswer(question.key, next, scope);
  return (
    <div className="question">
      <p className="prompt">{question.prompt}</p>
      {question.note && <p className="note">{question.note}</p>}
      {shareable && (
        <div className="choices">
          <label>
            להחיל על{" "}
            <select value={scope} onChange={(event) => setSelectedScope(event.currentTarget.value === "all" ? "all" : "year")}>
              <option value="year">השנה הזו בלבד</option>
              <option value="all">כל השנים שנבחרו (ברירת מחדל)</option>
            </select>
          </label>
          {local && (
            <span className="note" aria-live="polite">
              לשנה הזו <strong>{describe(value)}</strong> · ברירת המחדל המשותפת <strong>{describe(sharedValue)}</strong>
            </span>
          )}
          {!local && sharedValue !== undefined && <span className="note">השנה הזו משתמשת בתשובה המשותפת</span>}
          {local && sharedValue !== undefined && (
            <button type="button" className="link" onClick={() => {
              onAnswer(question.key, null, "inherit");
              setSelectedScope(null);
            }}>
              להשתמש בתשובה המשותפת גם השנה
            </button>
          )}
        </div>
      )}
      {options.length > 0 ? (
        <div className="choices">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={displayed === option.value ? "choice chosen" : "choice"}
              aria-pressed={displayed === option.value}
              onClick={() => save(option.value)}
            >
              {option.label}
            </button>
          ))}
          {displayed !== undefined && (
            <button type="button" className="link" onClick={() => save(null)}>
              לנקות תשובה
            </button>
          )}
        </div>
      ) : question.kind === "yearMonth" ? (
        <MonthAnswer key={`${scope}:${JSON.stringify(displayed)}`} value={displayed} onSave={save} />
      ) : (
        <input
          key={`${scope}:${String(displayed)}`}
          type={question.kind === "number" || question.kind === "year" ? "number" : "text"}
          defaultValue={typeof displayed === "string" || typeof displayed === "number" ? String(displayed) : ""}
          onBlur={(event) => {
            const raw = event.currentTarget.value.trim();
            if (raw === "" || raw === String(displayed)) return;
            save(question.kind === "number" || question.kind === "year" ? Number(raw) : raw);
          }}
        />
      )}
    </div>
  );
}

function MonthAnswer({ value, onSave }: { value: unknown; onSave: (value: unknown) => void }) {
  const initial = value as { year?: number; month?: number } | undefined;
  const [month, setMonth] = useState(initial?.year && initial.month
    ? `${initial.year}-${String(initial.month).padStart(2, "0")}`
    : "");
  return (
    <div className="choices">
      <input type="month" aria-label="חודש ושנה" value={month} onChange={(event) => setMonth(event.currentTarget.value)} />
      <button type="button" disabled={!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)} onClick={() => {
        const [year, selectedMonth] = month.split("-").map(Number);
        onSave({ year, month: selectedMonth });
      }}>
        לשמור
      </button>
      {value !== undefined && <button type="button" className="link" onClick={() => onSave(null)}>לנקות תשובה</button>}
    </div>
  );
}

function DocumentsScreen(props: {
  draft: DraftView;
  onImport: (kind: string) => void;
  onRecordOnHand: (kind: string) => void;
  onNext: () => void;
}) {
  return (
    <section>
      <h2>מסמכים</h2>
      <p>הרשימה נגזרת מהתשובות בשאלון. היא מתעדכנת מעצמה כשתשובה משתנה.</p>

      {props.draft.requirements.length === 0 && <p>אין מסמכים נדרשים לפי התשובות עד כה.</p>}

      <table>
        <thead>
          <tr>
            <th>מסמך</th>
            <th>מצב</th>
            <th>נדרש בעקבות</th>
            <th>פעולות</th>
          </tr>
        </thead>
        <tbody>
          {props.draft.requirements.map((requirement) => (
            <tr key={requirement.kind}>
              <td>{requirement.label}</td>
              <td className={requirement.status === "missing" ? "bad" : requirement.status === "attached" ? "good" : ""}>
                {REQUIREMENT_LABELS[requirement.status] ?? requirement.status}
              </td>
              <td>
                <ul>
                  {requirement.becauseOf.map((because) => (
                    <li key={because.questionKey}>{because.prompt}</li>
                  ))}
                </ul>
              </td>
              <td>
                <button type="button" onClick={() => props.onImport(requirement.kind)}>
                  העלאת קובץ
                </button>
                <button type="button" onClick={() => props.onRecordOnHand(requirement.kind)}>
                  המסמך בידי, אזין ידנית
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="note">
        אין OCR בגרסה הזו. מסמך סרוק שאין בו שכבת טקסט מועבר להזנה ידנית לצד תצוגת המסמך, וכל ערך שנקרא מוצג
        לאישור ולא מאושר מעצמו.
      </p>

      <div className="actions">
        <button type="button" onClick={props.onNext}>
          לבקרת הנתונים
        </button>
      </div>
    </section>
  );
}

/**
 * Shows how much of a pension is exempt under section 9A, so the taxpayer can
 * enter the taxable remainder in field 258 or 272. The number is shown, never
 * written into the case: approving a value stays the user's act.
 */
function PensionExemption({ caseId }: { caseId: string }) {
  const [view, setView] = useState<PensionExemptionView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setView(await api.pensionExemption(caseId));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  }, [caseId]);

  if (error) return <p className="banner error">{error}</p>;
  if (view === null) return null;
  return (
    <section className="panel">
      <h3>קצבה פטורה לפי סעיף 9א</h3>
      {view.kind === "blocked" ? (
        <p>{view.note ?? "החישוב חסום"} </p>
      ) : (
        <table>
          <tbody>
            <tr>
              <th>תקרת הקצבה המזכה לחודשים שדווחו</th>
              <td>{formatAgorot(view.ceilingForMonths)}</td>
            </tr>
            <tr>
              <th>החלק הפטור</th>
              <td>{formatAgorot(view.exempt)}</td>
            </tr>
            <tr>
              <th>החלק החייב, לשדה 258 או 272</th>
              <td>{formatAgorot(view.taxable)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * How much of a grant paid on leaving work is exempt under section 9(7a), so
 * the taxpayer can enter the taxable remainder in field 258 or 272.
 */
function RetirementGrant({ caseId }: { caseId: string }) {
  const [view, setView] = useState<RetirementGrantView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setView(await api.retirementGrant(caseId));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  }, [caseId]);

  if (error) return <p className="banner error">{error}</p>;
  if (view === null) return null;
  return (
    <section className="panel">
      <h3>מענק פרישה, סעיף 9(7א)</h3>
      {view.kind === "blocked" ? (
        <p>{view.note ?? "החישוב חסום"}</p>
      ) : (
        <GrantFigures view={view} taxableLabel="החלק החייב, לשדה 258 או 272" />
      )}
    </section>
  );
}

/**
 * The three figures both grants produce. Shared so the death grant cannot
 * drift from the retirement one in wording or in rounding.
 */
function GrantFigures(props: {
  view: { perYear: string; exempt: string; taxable: string };
  taxableLabel: string;
}) {
  return (
    <table>
      <tbody>
        <tr>
          <th>פטור לכל שנת עבודה</th>
          <td>{formatAgorot(props.view.perYear)}</td>
        </tr>
        <tr>
          <th>החלק הפטור</th>
          <td>{formatAgorot(props.view.exempt)}</td>
        </tr>
        <tr>
          <th>{props.taxableLabel}</th>
          <td>{formatAgorot(props.view.taxable)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * A grant paid on death. This panel is deliberately NOT part of the estimate:
 * form 135 has no field for such a grant, so what it shows is the exempt
 * figure and the route to take instead.
 */
function DeathGrant({ caseId }: { caseId: string }) {
  const [view, setView] = useState<DeathGrantView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setView(await api.deathGrant(caseId));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  }, [caseId]);

  if (error) return <p className="banner error">{error}</p>;
  if (view === null) return null;
  return (
    <section className="panel">
      <h3>מענק עקב מוות, סעיף 9(7א)(ב)</h3>
      {view.kind === "blocked" ? (
        <p>{view.note ?? "החישוב חסום"}</p>
      ) : (
        <>
          <p className="banner warn">
            טופס 135 אינו מכסה מענק עקב מוות. הסכומים כאן הם להסבר בלבד, והדיווח הוא בטופס{" "}
            {view.requiredForm}.
          </p>
          <GrantFigures
            view={view}
            taxableLabel={`החלק החייב, לטופס ${view.requiredForm}`}
          />
          <p>
            על החלק החייב חל סעיף 125א, שמגביל את שיעור המס ל-{view.maxRateBps / 100}%. מס יסף
            לפי סעיף 121ב עשוי לחול מעליו, ולכן זו אינה תקרה מוחלטת.
          </p>
          <p>מסלולים חלופיים שאפשר לבחור, ואינם מחושבים כאן:</p>
          <ul>
            {view.alternativeRoutes.map((route) => (
              <li key={route}>{route}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Looks up a favoured settlement so the user can copy its rate and ceiling into
 * fields 093/193 by hand. The estimate stays blocked either way: the list is
 * verified, applying the discount to the tax is not.
 */
function SettlementLookup() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Settlement[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (text: string) => {
    setQuery(text);
    setError(null);
    if (text.trim().length < 2) {
      setRows(null);
      return;
    }
    try {
      setRows(await api.searchSettlements(text.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  return (
    <section className="panel">
      <h3>יישוב מזכה</h3>
      <p>
        שיעור ההנחה והתקרה נקראו מלוח העזר הרשמי של שנת המס, וקוד התקרה מאשף היישובים של הסימולטור. יש
        להעתיק אותם לשדות 093 או 193 יחד עם מספר חודשי המגורים. ההנחה נכנסת לאומדן כזיכוי מהמס.
      </p>
      <label>
        שם היישוב
        <input type="text" value={query} onChange={(e) => void search(e.target.value)} />
      </label>
      {error && <p className="banner error">{error}</p>}
      {rows !== null && rows.length === 0 && <p>לא נמצא יישוב בשם הזה ברשימה של שנת המס.</p>}
      {rows !== null && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>יישוב</th>
              <th>שיעור</th>
              <th>תקרה</th>
              <th>קוד תקרה</th>
              <th>סמל</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>
                  {row.name}
                  {row.effectiveFrom && <span className="note"> מיום {row.effectiveFrom}</span>}
                  {row.splitPeriod && (
                    <span className="note"> השיעור והתקרה השתנו במהלך שנת המס. היישוב מופיע בנספח של לוח העזר, ושם מוצגים שני שיעורים לשתי תקופות</span>
                  )}
                </td>
                <td>{row.discountBps === null ? "לפי הנספח" : `${row.discountBps / 100}%`}</td>
                <td>{row.incomeCeiling === null ? "לפי הנספח" : formatAgorot(row.incomeCeiling)}</td>
                <td>{row.ceilingCode ?? ""}</td>
                <td>{row.symbol ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ReviewScreen(props: {
  draft: DraftView;
  caseId: string;
  showSettlementLookup: boolean;
  showPensionExemption: boolean;
  showRetirementGrant: boolean;
  showDeathGrant: boolean;
  onEnterValue: (fieldKey: string, role: "registered" | "partner" | "household", amountAgorot: string) => void;
  onNext: () => void;
}) {
  const [pending, setPending] = useState<Record<string, string>>({});
  const inScope = useMemo(() => new Set(props.draft.fieldsInScope), [props.draft.fieldsInScope]);
  const rows = props.draft.form135.filter((value) => inScope.has(value.fieldKey) || value.state === "approved");

  return (
    <section>
      <h2>בקרת נתונים</h2>
      <p>
        כל ערך מוצג מול הקוד שלו בטופס. ערך חסר, אפס מאושר, ערך סותר וערך שאינו רלוונטי הם מצבים נפרדים, ואפס
        אינו חוסר.
      </p>

      {props.showSettlementLookup && <SettlementLookup />}
      {props.showPensionExemption && <PensionExemption caseId={props.caseId} />}
      {props.showRetirementGrant && <RetirementGrant caseId={props.caseId} />}
      {props.showDeathGrant && <DeathGrant caseId={props.caseId} />}

      <table>
        <thead>
          <tr>
            <th>קוד</th>
            <th>שדה</th>
            <th>מצב</th>
            <th>סכום</th>
            <th>הזנה ידנית</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((value) => (
            <tr key={value.code}>
              <td className="code">{value.code}</td>
              <td>{value.fieldKey}</td>
              <td className={value.state === "approved" ? "good" : value.state === "missing" ? "bad" : ""}>
                {STATE_LABELS[value.state] ?? value.state}
              </td>
              <td>{formatAgorot(value.amount)}</td>
              <td>
                <input
                  inputMode="decimal"
                  placeholder="בשקלים"
                  value={pending[value.code] ?? ""}
                  onChange={(event) => setPending({ ...pending, [value.code]: event.currentTarget.value })}
                />
                <button
                  type="button"
                  disabled={!/^\d+(\.\d{1,2})?$/.test(pending[value.code] ?? "")}
                  onClick={() => {
                    const raw = pending[value.code] ?? "";
                    const [whole, frac = ""] = raw.split(".");
                    const agorot = `${whole}${frac.padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");
                    props.onEnterValue(value.fieldKey, value.role, agorot);
                    setPending({ ...pending, [value.code]: "" });
                  }}
                >
                  לאשר
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {props.draft.irrelevantFieldKeys.length > 0 && (
        <p className="note">
          שדות שהוצאו מההיקף בעקבות תשובה: {props.draft.irrelevantFieldKeys.join(", ")}. הם אינם נכללים בסיכום
          הפעיל.
        </p>
      )}

      <div className="actions">
        <button type="button" onClick={props.onNext}>
          לתוצאה
        </button>
      </div>
    </section>
  );
}

function ResultScreen(props: {
  draft: DraftView;
  onExport: () => void;
  onLoadSheet: () => Promise<CopySheetRow[]>;
  onOpenLink: (url: string) => void;
}) {
  const [sheet, setSheet] = useState<CopySheetRow[] | null>(null);
  useEffect(() => {
    void props.onLoadSheet().then(setSheet);
  }, [props]);

  const { estimate } = props.draft;

  return (
    <section>
      <h2>תוצאה והכנת הגשה</h2>

      {props.draft.creditPoints !== null && (
        <p>
          נקודות זיכוי לפי התשובות: <strong>{props.draft.creditPoints}</strong>
        </p>
      )}

      {estimate.kind === "blocked" ? (
        <div className="banner warn">
          <strong>האומדן חסום. הטיוטה זמינה.</strong>
          <ul>
            {props.draft.estimateBlockedBecause.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <p>
            הכלי אינו מציג מספר שאינו נשען על כלל שאומת מול הסימולטור הרשמי. זו החלטה, לא תקלה.
          </p>
        </div>
      ) : (
        <div className="estimate">
          {estimate.value.people.length > 1 && (
            <table>
              <caption>
                כל בן זוג מחושב בנפרד על סולם המדרגות שלו ועם נקודות הזיכוי שלו, לפי סעיף 66
              </caption>
              <thead>
                <tr>
                  <th>בן הזוג</th>
                  <th>הכנסה חייבת</th>
                  <th>מס לפני זיכויים</th>
                  <th>נקודות זיכוי</th>
                  <th>זיכויים אחרים</th>
                  <th>מס לאחר זיכויים</th>
                </tr>
              </thead>
              <tbody>
                {estimate.value.people.map((person) => (
                  <tr key={person.role}>
                    <td>{person.role === "registered" ? "בן הזוג הרשום" : "בן או בת הזוג"}</td>
                    <td>{formatAgorot(person.taxableIncome)}</td>
                    <td>{formatAgorot(person.grossTax)}</td>
                    <td>{formatAgorot(person.creditPointsValue)}</td>
                    <td>{formatAgorot(person.otherCredits)}</td>
                    <td>{formatAgorot(person.taxAfterCredits)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <table>
            <tbody>
              {estimate.trace.map((step) => (
                <tr key={step.key}>
                  <td>{step.label}</td>
                  <td className="detail">{step.detail}</td>
                  <td>{formatAgorot(step.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={estimate.value.direction === "refund" ? "banner ok" : "banner warn"}>
            {estimate.value.direction === "refund" && <>אומדן יתרה לטובתך: {formatAgorot(estimate.value.balance)}</>}
            {estimate.value.direction === "payment" && (
              <>
                אומדן יתרה לתשלום: {formatAgorot(estimate.value.balance)}. הגשת הדוח עלולה ליצור חוב. ההחלטה
                בידיך.
              </>
            )}
            {estimate.value.direction === "nil" && <>האומדן מצביע על אפס יתרה.</>}
          </p>
          {estimate.value.displayRoundingUnverified && (
            <p className="note">אחד הסכומים נופל על חצי שקל, ועיגול התצוגה במקרה הזה טרם אומת מול הסימולטור.</p>
          )}
          <p className="note">יתרת המס להחזר או לתשלום צמודה ונושאת ריבית מתום שנת המס.</p>
        </div>
      )}

      {props.draft.blockingRequirements.length > 0 && (
        <div className="banner warn">
          <strong>מסמכים חסרים:</strong>
          <ul>
            {props.draft.blockingRequirements.map((requirement) => (
              <li key={requirement.label}>{requirement.label}</li>
            ))}
          </ul>
        </div>
      )}

      <h3>דף העתקה לטופס 135</h3>
      <p className="note">
        הטופס הרשמי אינו טופס למילוי, ולכן זהו דף העתקה לפי קודים. יש לאמת כל יעד במסך השידור לפני העתקה,
        במיוחד את שיוך תקבולי ביטוח לאומי.
      </p>
      <table>
        <thead>
          <tr>
            <th>קוד</th>
            <th>שדה</th>
            <th>להעתקה</th>
          </tr>
        </thead>
        <tbody>
          {(sheet ?? []).map((row) => (
            <tr key={row.code}>
              <td className="code">{row.code}</td>
              <td>
                {row.label}
                <span className="note"> {row.note}</span>
              </td>
              <td>{row.display}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="actions">
        <button type="button" onClick={props.onExport}>
          שמירת הטיוטה ודף ההעתקה
        </button>
        <button type="button" className="link" onClick={() => props.onOpenLink("https://www.gov.il/he/service/itc135")}>
          דף השירות להגשת החזר מס
        </button>
        <button
          type="button"
          className="link"
          onClick={() => props.onOpenLink("https://secapp.taxes.gov.il/shSimulatorMas")}
        >
          סימולטור רשות המסים
        </button>
      </div>
    </section>
  );
}
