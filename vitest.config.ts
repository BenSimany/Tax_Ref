import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Tests run against the TypeScript sources, not dist, so the suite never
 * depends on a build step. `npm run typecheck` is what proves the published
 * entry points resolve.
 */
const pkg = (name: string) =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@tax/core-model": pkg("core-model"),
      "@tax/rules-data": pkg("rules-data"),
      "@tax/rules-engine": pkg("rules-engine"),
      "@tax/field-catalog": pkg("field-catalog"),
      "@tax/persistence": pkg("persistence"),
      "@tax/ingest": pkg("ingest"),
      "@tax/questionnaire": pkg("questionnaire"),
      "@tax/doc-requirements": pkg("doc-requirements"),
      "@tax/usecases": pkg("usecases"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    environment: "node",
  },
});
