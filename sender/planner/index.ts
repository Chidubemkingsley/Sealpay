/**
 * The planners: Groq when its key is present, and always the rules as the
 * fallback. `SEALPAY_PLANNER=rules` (set for every test and CI run) uses the
 * rules only, so no test or CI run can call a paid model or need a key.
 *
 * Mirrors the planner-selection pattern of an earlier Apache-2.0 project; see NOTICE.
 */
import { groqPlannerFromEnv } from "./groq.ts";
import { RulePlanner } from "./rules.ts";
import type { Planner } from "./types.ts";

export { decide, parseDraft, type DraftAttempt, type DraftResult } from "./decide.ts";
export { GroqPlanner, groqPlannerFromEnv, groqKey, GROQ_MODEL, GROQ_URL, GROQ_KEY_FILE, buildGroqRequest, httpTransport, type ChatTransport, type ChatCompletion } from "./groq.ts";
export { RulePlanner } from "./rules.ts";
export { SYSTEM_PROMPT, buildUserContent } from "./prompt.ts";
export type { DraftInput, DraftOutput, NoteDraft, Planner } from "./types.ts";
export { DRAFT_SCHEMA, PlannerUnavailable } from "./types.ts";

export function defaultPlanners(env: Record<string, string | undefined> = process.env): Planner[] {
  const rules = new RulePlanner();
  if (env.SEALPAY_PLANNER === "rules") return [rules];
  const groq = groqPlannerFromEnv(env);
  return groq ? [groq, rules] : [rules];
}
