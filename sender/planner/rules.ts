/**
 * The rule-based drafter: used when Groq is unavailable, refuses, or returns
 * something unusable. It ignores nothing and guesses nothing: the amount is
 * the first plain number in the payer's request, the memo is the request
 * itself (truncated), and the expiry is the first "N hours" in the text or
 * the CLI's default. When the request names no amount, it drafts "0" so the
 * clamped draft is rejected and the payer is told, rather than a guess being
 * sealed.
 */
import type { DraftInput, DraftOutput, Planner } from "./types.ts";

const AMOUNT_RE = /(?:\d{1,18}(?:\.\d{1,18})?)/;
const HOURS_RE = /(\d{1,3})\s*(?:h\b|hour|hours|hr\b)/i;

export class RulePlanner implements Planner {
  readonly name = "rules" as const;

  async draft(input: DraftInput): Promise<DraftOutput> {
    const request = input.request.trim();
    const amount = AMOUNT_RE.exec(request)?.[0] ?? "0";
    const hours = Number(HOURS_RE.exec(request)?.[1] ?? 24);
    const memo = request.length > input.limits.memoMaxLength
      ? `${request.slice(0, input.limits.memoMaxLength)}…`
      : request;
    return {
      draft: {
        amount,
        memo,
        hours,
        rationale: amount === "0"
          ? "rule-based: no amount was found in the request"
          : "rule-based: the amount taken from the request, the memo from its text",
      },
    };
  }
}
