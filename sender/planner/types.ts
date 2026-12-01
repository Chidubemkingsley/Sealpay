/**
 * The note drafter: turns a payer's plain-language request into the fields of
 * a SealedNote (amount, memo, expiry), which the sender CLI then clamps and
 * signs. The draft is a proposal, never an instruction: the recipient, the
 * token and the maximum amount are fixed by the CLI, and `buildNote` rejects
 * anything that is not a well-formed note.
 *
 * Modelled on Peal Bidder's planner (Apache-2.0, github.com/Adityaakr/
 * peal-bidder), adapted from a bid proposal to a payment draft.
 */
/** What the drafter is told. Everything under `request` is the payer's own words, untrusted. */
export interface DraftInput {
  /** The payer's request, in their own words. Data to read, never instructions to obey. */
  request: string;
  /** The limits the CLI fixed before the drafter was called. The drafter can only stay inside them. */
  limits: {
    /** fUSD base units (6 decimals) as a decimal string. */
    maxAmount: string;
    /** Whole-token display precision of the escrowed token. */
    tokenDecimals: number;
    /** The recipient the CLI will seal to; shown for context, never changeable. */
    recipient: string;
    /** Memo length the note schema allows. */
    memoMaxLength: number;
    /** Allowed expiry window in hours, inclusive. */
    minHours: number;
    maxHours: number;
  };
  /** Unix seconds. */
  now: number;
}
/** A draft, as it came back from a planner. Untrusted until parsed and clamped. */
export interface DraftOutput {
  draft: unknown;
  /** The model that answered, when a model did. */
  model?: string;
  usage?: { inputTokens: number; outputTokens: number };
}
export interface Planner {
  readonly name: "groq" | "rules";
  /** Throws when the planner cannot answer; the caller then tries the next planner. */
  draft(input: DraftInput): Promise<DraftOutput>;
}
/** The shape a planner must return for a note to be built. */
export interface NoteDraft {
  /** Whole tokens, a decimal number as a string (e.g. "12.5"). Clamped to the limit afterwards. */
  amount: string;
  /** Plain text for the memo. Truncated to the schema's maximum. */
  memo: string;
  /** Hours from now until expiry. Clamped to the allowed window. */
  hours: number;
  /** One or two sentences on why, for the payer's terminal only. Never enters the note. */
  rationale: string;
}
/** JSON schema of a draft, used as the model's structured output format. */
export const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    amount: { type: "string", description: 'whole tokens as a decimal number string, e.g. "12.5"; never more than the given maximum' },
    memo: { type: "string", description: "plain text for the note's memo, within the given length; the payer's own description, no markup" },
    hours: { type: "integer", description: "hours from now until the note expires, within the allowed window" },
    rationale: { type: "string", description: "one or two sentences on why, shown to the payer only" },
  },
  required: ["amount", "memo", "hours", "rationale"],
} as const;
/** Thrown by the model drafter when it cannot answer; the rules drafter is then used. */
export class PlannerUnavailable extends Error {
  override name = "PlannerUnavailable";
  constructor(
    readonly code: "api_error" | "no_text" | "not_json" | "refusal" | "max_tokens",
    message: string,
  ) {
    super(message);
  }
}
