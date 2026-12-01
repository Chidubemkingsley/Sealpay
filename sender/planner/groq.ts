/**
 * The drafter through Groq's OpenAI-compatible chat API, with a JSON-schema
 * structured output and a token cap. One short request per draft; the rules
 * drafter answers whenever the key is absent, the call fails, or the model
 * returns something unusable, so a draft is always produced and no test or
 * CI run needs a key (SEALPAY_PLANNER=rules disables this path entirely).
 *
 * The key is read from GROQ_API_KEY or from `~/.qore-sealpay/groq.env`
 * (mode 0600), never from the repository, and is never logged.
 *
 * Mirrors the model-planner pattern of an earlier Apache-2.0 project; see NOTICE.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadSecrets } from "qore-pq-kit";
import { SYSTEM_PROMPT, buildUserContent } from "./prompt.ts";
import { DRAFT_SCHEMA, PlannerUnavailable, type DraftInput, type DraftOutput, type Planner } from "./types.ts";

export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_MODEL = "llama-3.3-70b-versatile";
export const MAX_TOKENS = 512;
export const TIMEOUT_MS = 30_000;

/** The request the drafter sends (no key in it). */
export function buildGroqRequest(input: DraftInput, model = GROQ_MODEL) {
  return {
    model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserContent(input) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "note_draft", strict: true, schema: DRAFT_SCHEMA },
    },
    max_tokens: MAX_TOKENS,
    temperature: 0,
  };
}

/** The part of an OpenAI-style chat completion the drafter reads. */
export interface ChatCompletion {
  model?: string;
  choices?: { finish_reason?: string | null; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: number | string };
}

export type ChatTransport = (body: unknown) => Promise<{ status: number; json: ChatCompletion }>;

export function httpTransport(apiKey: string, url = GROQ_URL): ChatTransport {
  return async (body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let json: ChatCompletion = {};
    try {
      json = (await res.json()) as ChatCompletion;
    } catch {
      // keep {}
    }
    return { status: res.status, json };
  };
}

export class GroqPlanner implements Planner {
  readonly name = "groq" as const;
  constructor(
    private readonly send: ChatTransport,
    private readonly model = GROQ_MODEL,
  ) {}

  async draft(input: DraftInput): Promise<DraftOutput> {
    let res: Awaited<ReturnType<ChatTransport>>;
    try {
      res = await this.send(buildGroqRequest(input, this.model));
    } catch (err) {
      throw new PlannerUnavailable("api_error", `the Groq call failed: ${(err as Error).name}`);
    }
    if (res.status !== 200 || res.json.error) {
      const code = res.json.error?.code ?? res.status;
      throw new PlannerUnavailable("api_error", `Groq answered ${String(code)}`);
    }
    const choice = res.json.choices?.[0];
    if (!choice) throw new PlannerUnavailable("no_text", "Groq returned no choice");
    if (choice.message?.refusal || choice.finish_reason === "content_filter") throw new PlannerUnavailable("refusal", "the model declined");
    if (choice.finish_reason === "length") throw new PlannerUnavailable("max_tokens", "the model ran out of output tokens");
    const text = choice.message?.content;
    if (!text) throw new PlannerUnavailable("no_text", "the model returned no text");
    let draft: unknown;
    try {
      draft = JSON.parse(text);
    } catch {
      throw new PlannerUnavailable("not_json", "the model's answer is not JSON");
    }
    const usage = res.json.usage;
    return {
      draft,
      model: res.json.model ?? this.model,
      ...(usage ? { usage: { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 } } : {}),
    };
  }
}

export const GROQ_KEY_FILE = join(homedir(), ".qore-sealpay", "groq.env");

/** The key from GROQ_API_KEY, else from the payer's 0600 file; undefined when neither is there. */
export function groqKey(env: Record<string, string | undefined> = process.env, file = GROQ_KEY_FILE): string | undefined {
  const fromEnv = env.GROQ_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  if (!existsSync(file)) return undefined;
  return loadSecrets(file).GROQ_API_KEY?.trim() || undefined;
}

export function groqPlannerFromEnv(env: Record<string, string | undefined> = process.env, file?: string): GroqPlanner | undefined {
  const key = groqKey(env, file);
  return key ? new GroqPlanner(httpTransport(key)) : undefined;
}
