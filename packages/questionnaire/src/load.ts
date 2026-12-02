/** Reads the questionnaire graph from data/questionnaire/<version>.json. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseQuestionnaire, QuestionnaireError, type Questionnaire } from "./schema.js";

const cache = new Map<string, Questionnaire>();

export function loadQuestionnaire(version: string, dataRoot: string): Questionnaire {
  const key = `${dataRoot}::${version}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const path = join(dataRoot, `${version}.json`);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (cause) {
    throw new QuestionnaireError(`cannot read the questionnaire at ${path}`, { cause });
  }
  const graph = parseQuestionnaire(JSON.parse(raw));
  if (graph.version !== version) {
    throw new QuestionnaireError(`the questionnaire at ${path} declares version ${graph.version}`);
  }
  cache.set(key, graph);
  return graph;
}

export function clearQuestionnaireCache(): void {
  cache.clear();
}
