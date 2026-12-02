import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openSession, yearAvailability } from "@tax/usecases";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

describe("smoke: the app's own path into tax year 2020", () => {
  it("lists 2020 as usable and opens a session for it", () => {
    const paths = {
      taxDataRoot: join(ROOT, "data", "tax"),
      questionnaireRoot: join(ROOT, "data", "questionnaire"),
      databasePath: join(mkdtempSync(join(tmpdir(), "smoke2020-")), "tax-ref.db"),
    };
    const y2020 = yearAvailability(paths.taxDataRoot).find((y) => y.taxYear === 2020)!;
    expect(y2020.usable).toBe(true);
    expect(y2020.missing).toBeNull();

    const session = openSession({ taxYear: 2020, paths });
    expect(session.ruleVersion).toMatch(/^2020\./);
    expect(session.taxYear).toBe(2020);
    expect(session.mappingVersion).toMatch(/^135\.2020\./);
    // The year carries its own catalog, settlement list and graph, not 2021's.
    expect(session.catalog.taxYear).toBe(2020);
    expect(session.settlements.taxYear).toBe(2020);
    expect(session.graph.length ?? Object.keys(session.graph).length).toBeGreaterThan(0);
  });
});
