/**
 * The state machines of spec 3.2. Transitions live here and nowhere else, so
 * no screen and no use case can invent a transition of its own.
 */

export const DOCUMENT_STATES = [
  "imported",
  "classified",
  "extracted",
  "needsManual",
  "approved",
  "rejected",
  "superseded",
] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

export const CANDIDATE_STATES = ["proposed", "approved", "rejected"] as const;
export type CandidateState = (typeof CANDIDATE_STATES)[number];

/**
 * Derived state of a target field. Never stored (spec 3.1).
 * - missing: a required field with no candidate
 * - pending: has candidates, none approved yet
 * - conflict: more than one approved candidate that cannot be summed
 * - irrelevant: an answer took this field out of scope
 * - approved: ready to be copied out
 */
export const FIELD_STATES = ["missing", "pending", "conflict", "irrelevant", "approved"] as const;
export type FieldState = (typeof FIELD_STATES)[number];

const DOCUMENT_TRANSITIONS: Readonly<Record<DocumentState, readonly DocumentState[]>> = {
  imported: ["classified", "rejected"],
  classified: ["extracted", "needsManual", "rejected"],
  extracted: ["approved", "needsManual", "rejected"],
  needsManual: ["extracted", "approved", "rejected"],
  // An approved document can be reopened for review, or replaced by a newer one.
  approved: ["extracted", "superseded", "rejected"],
  rejected: [],
  superseded: [],
};

const CANDIDATE_TRANSITIONS: Readonly<Record<CandidateState, readonly CandidateState[]>> = {
  proposed: ["approved", "rejected"],
  // A correction rejects the old candidate and creates a new one in the same transaction.
  approved: ["rejected"],
  rejected: [],
};

export class TransitionError extends Error {
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`${machine}: ${from} -> ${to} is not a legal transition`);
  }
}

export function canTransitionDocument(from: DocumentState, to: DocumentState): boolean {
  return DOCUMENT_TRANSITIONS[from].includes(to);
}

export function transitionDocument(from: DocumentState, to: DocumentState): DocumentState {
  if (!canTransitionDocument(from, to)) throw new TransitionError("document", from, to);
  return to;
}

export function canTransitionCandidate(from: CandidateState, to: CandidateState): boolean {
  return CANDIDATE_TRANSITIONS[from].includes(to);
}

export function transitionCandidate(from: CandidateState, to: CandidateState): CandidateState {
  if (!canTransitionCandidate(from, to)) throw new TransitionError("candidate", from, to);
  return to;
}

/** A document in one of these states contributes nothing to the draft. */
export function documentContributes(state: DocumentState): boolean {
  return state === "approved";
}

/** Only approved candidates are summed (spec 3.2). */
export function candidateContributes(state: CandidateState): boolean {
  return state === "approved";
}

export function isTerminalDocumentState(state: DocumentState): boolean {
  return DOCUMENT_TRANSITIONS[state].length === 0;
}
