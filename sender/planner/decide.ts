/**
 * Drafting: ask each planner in turn (Groq first when configured, then the
 * rules) until one returns a well-formed draft, then clamp it against the
 * limits the CLI fixed. The model's text is untrusted: the clamp keeps the
 * amount at or below the ceiling, the memo inside the schema, and the expiry
 * inside the window; the recipient, token and keys are never in the draft at
 * all.
 */
import type { NoteDraft, Planner, DraftInput } from "./types.ts";

export interface DraftAttempt {
  planner: Planner["name"];
  /** Why this planner's answer was not used. */
  error: string;
}

export interface DraftResult {
  /** The planner whose draft was used, or "none" when every planner failed. */
  source: Planner["name"] | "none";
  model?: string;
  usage?: { inputTokens: number; outputTokens: number };
  draft: NoteDraft | undefined;
  /** Planners that were tried before and failed. */
  attempts: DraftAttempt[];
}

/** The amount as a decimal whole-token string, at or below the ceiling. */
function clampedAmount(raw: string, maxAmount: string): string | undefined {
  if (!/^\d{1,18}(?:\.\d{1,18})?$/.test(raw.trim())) return undefined;
  const value = Number(raw);
  const max = Number(maxAmount);
  if (!Number.isFinite(value) || !Number.isFinite(max)) return undefined;
  if (value <= 0) return undefined;
  return String(Math.min(value, max));
}

/** Read a planner's raw output as a draft, or undefined when it is not one. */
export function parseDraft(raw: unknown): NoteDraft | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.amount !== "string" || typeof r.memo !== "string" || typeof r.rationale !== "string") return undefined;
  if (typeof r.hours !== "number" || !Number.isInteger(r.hours)) return undefined;
  const draft: NoteDraft = { amount: r.amount, memo: r.memo, hours: r.hours, rationale: r.rationale };
  if (clampedAmount(draft.amount, "1e18") === undefined) return undefined;
  return draft;
}

export async function decide(input: DraftInput, planners: Planner[]): Promise<DraftResult> {
  const attempts: DraftAttempt[] = [];
  for (const planner of planners) {
    try {
      const out = await planner.draft(input);
      const draft = parseDraft(out.draft);
      if (!draft) {
        attempts.push({ planner: planner.name, error: "the output is not a well-formed draft" });
        continue;
      }
      const amount = clampedAmount(draft.amount, input.limits.maxAmount);
      if (!amount) {
        attempts.push({ planner: planner.name, error: "the draft names no positive amount" });
        continue;
      }
      return {
        source: planner.name,
        ...(out.model ? { model: out.model } : {}),
        ...(out.usage ? { usage: out.usage } : {}),
        attempts,
        draft: {
          amount,
          memo: draft.memo.slice(0, input.limits.memoMaxLength),
          hours: Math.min(Math.max(draft.hours, input.limits.minHours), input.limits.maxHours),
          rationale: draft.rationale,
        },
      };
    } catch (err) {
      attempts.push({ planner: planner.name, error: (err as Error).message });
    }
  }
  return { source: "none", attempts, draft: undefined };
}
