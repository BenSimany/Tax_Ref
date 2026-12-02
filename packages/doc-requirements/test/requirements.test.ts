import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadQuestionnaire, type Answers } from "@tax/questionnaire";
import {
  blockingRequirements,
  questionsRequiring,
  requiredDocuments,
  requirementsSummary,
  unexpectedDocuments,
  type AttachedDocument,
} from "@tax/doc-requirements";

const DATA_ROOT = join(fileURLToPath(new URL("../../../data/questionnaire", import.meta.url)));
const graph = loadQuestionnaire("v1", DATA_ROOT);

const attached = (over: Partial<AttachedDocument> = {}): AttachedDocument => ({
  id: "doc-1",
  kind: "form106",
  state: "approved",
  personId: "person-1",
  taxYear: 2025,
  ...over,
});

const kindsOf = (answers: Answers, docs: readonly AttachedDocument[] = []) =>
  requiredDocuments(graph, answers, docs).map((r) => r.kind);

describe("deriving the document list from the answers", () => {
  it("asks for nothing before anything is answered", () => {
    expect(requiredDocuments(graph, {}, [])).toEqual([]);
    expect(requirementsSummary([])).toContain("אין מסמכים נדרשים");
  });

  it("asks for form 106 once the number of employers is given", () => {
    expect(kindsOf({ "employers.count": 2 })).toContain("form106");
  });

  it("does not ask for a document for a no answer", () => {
    expect(kindsOf({ "donations.any": "no" })).not.toContain("donationReceipt");
    expect(kindsOf({ "donations.any": "yes" })).toContain("donationReceipt");
  });

  it("asks for a document when the answer is unknown, because that is how it gets settled", () => {
    expect(kindsOf({ "pension.any": "yes", "pension.multipleEmployers": "unknown" })).toContain("form134");
  });

  it("does not ask for a document whose question is hidden", () => {
    // pension.multipleEmployers asks for form 134, but only after pension.any.
    expect(kindsOf({ "pension.multipleEmployers": "yes" })).not.toContain("form134");
  });

  it("asks for the residence certificate only when a favoured settlement applies", () => {
    expect(kindsOf({ "settlement.any": "yes" })).toContain("form1312A");
    expect(kindsOf({ "settlement.any": "no" })).not.toContain("form1312A");
  });

  it("records which answers made a document necessary", () => {
    const requirements = requiredDocuments(
      graph,
      { "employers.count": 2, "industrialShifts.any": "yes" },
      [],
    );
    const form106 = requirements.find((r) => r.kind === "form106")!;
    // Both the employer count and the shift question call for form 106, and they
    // produce one requirement rather than two.
    expect(form106.becauseOf.map((b) => b.questionKey)).toEqual([
      "employers.count",
      "industrialShifts.any",
    ]);
  });

  it("treats several kinds on one question as alternatives", () => {
    const requirements = requiredDocuments(graph, { "immigrant.any": "yes" }, []);
    const immigration = requirements.find((r) => r.kind === "immigrationCert")!;
    expect(immigration.alternatives).toEqual(["returningResidentCert"]);
    expect(immigration.label).toContain(" או ");
  });

  it("is satisfied by either of two alternative kinds", () => {
    const requirements = requiredDocuments(graph, { "immigrant.any": "yes" }, [
      attached({ id: "d1", kind: "returningResidentCert" }),
    ]);
    expect(requirements.find((r) => r.kind === "immigrationCert")!.status).toBe("attached");
  });
});

describe("the status of each requirement", () => {
  const answers = { "employers.count": 1 };

  it("is missing when nothing is attached", () => {
    const [requirement] = requiredDocuments(graph, answers, []);
    expect(requirement!.status).toBe("missing");
    expect(blockingRequirements([requirement!])).toHaveLength(1);
  });

  it("needs review while the document is attached but not approved", () => {
    const [requirement] = requiredDocuments(graph, answers, [attached({ state: "extracted" })]);
    expect(requirement!.status).toBe("needsReview");
    // Not blocking: it is in hand, it just has not been confirmed yet.
    expect(blockingRequirements([requirement!])).toHaveLength(0);
  });

  it("is attached once a document is approved", () => {
    const [requirement] = requiredDocuments(graph, answers, [attached()]);
    expect(requirement!.status).toBe("attached");
    expect(requirement!.satisfiedBy).toEqual(["doc-1"]);
  });

  it("falls back to superseded when the only document was replaced", () => {
    const [requirement] = requiredDocuments(graph, answers, [attached({ state: "superseded" })]);
    expect(requirement!.status).toBe("superseded");
    expect(blockingRequirements([requirement!])).toHaveLength(1);
  });

  it("ignores a rejected document", () => {
    const [requirement] = requiredDocuments(graph, answers, [attached({ state: "rejected" })]);
    expect(requirement!.status).toBe("superseded");
  });

  it("counts a corrected document as satisfying the requirement", () => {
    const [requirement] = requiredDocuments(graph, answers, [
      attached({ id: "old", state: "superseded" }),
      attached({ id: "new", state: "approved" }),
    ]);
    expect(requirement!.status).toBe("attached");
    expect(requirement!.satisfiedBy).toEqual(["new"]);
  });

  it("only counts a document of the right year when a year is given", () => {
    const requirements = requiredDocuments(graph, answers, [attached({ taxYear: 2024 })], {
      taxYear: 2025,
    });
    expect(requirements[0]!.status).toBe("missing");
  });

  it("summarises the screen in one line", () => {
    const requirements = requiredDocuments(
      graph,
      { "employers.count": 1, "donations.any": "yes", "capitalMarket.any": "yes" },
      [attached()],
    );
    const summary = requirementsSummary(requirements);
    expect(summary).toContain("מאושרים");
    expect(summary).toContain("חסרים");
  });
});

describe("documents no answer calls for", () => {
  it("surfaces an attachment that stopped being relevant", () => {
    const answers = { "employers.count": 1 };
    const docs = [attached(), attached({ id: "d2", kind: "form867" })];
    const requirements = requiredDocuments(graph, answers, docs);
    const unexpected = unexpectedDocuments(requirements, docs);
    expect(unexpected.map((d) => d.id)).toEqual(["d2"]);
  });

  it("does not complain about a document that is still called for", () => {
    const answers = { "employers.count": 1, "capitalMarket.any": "yes" };
    const docs = [attached(), attached({ id: "d2", kind: "form867" })];
    const requirements = requiredDocuments(graph, answers, docs);
    expect(unexpectedDocuments(requirements, docs)).toEqual([]);
  });

  it("ignores documents that were replaced or rejected", () => {
    const docs = [attached({ id: "d2", kind: "form867", state: "superseded" })];
    expect(unexpectedDocuments([], docs)).toEqual([]);
  });
});

describe("looking up the other way", () => {
  it("finds which questions ask for a given document", () => {
    const keys = questionsRequiring(graph, "form106").map((q) => q.key);
    expect(keys).toContain("employers.count");
    expect(keys).toContain("industrialShifts.any");
  });
});
