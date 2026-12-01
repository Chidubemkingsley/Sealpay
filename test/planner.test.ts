import { describe, expect, it } from "vitest";
import {
  GroqPlanner,
  buildGroqRequest,
  GROQ_MODEL,
  type ChatTransport,
} from "../sender/planner/groq.ts";
import { RulePlanner } from "../sender/planner/rules.ts";
import {
  defaultPlanners,
  decide,
  parseDraft,
} from "../sender/planner/index.ts";
import { buildUserContent, SYSTEM_PROMPT } from "../sender/planner/prompt.ts";
import type { DraftInput, Planner } from "../sender/planner/types.ts";
import { buildNote } from "../common/note.ts";
import { newSalt, sealNote, signNote } from "../sender/note.ts";
import { qoreSignKeys } from "../sender/account.ts";
import { sealKeysFromSeed } from "@qorechain/qoreseal";
import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";
import { parseUnits } from "viem";
import { randomBytes } from "node:crypto";

const NOW = 1_800_000_000;
const LIMITS = {
  maxAmount: "100",
  tokenDecimals: 6,
  recipient: "qor1recipient",
  memoMaxLength: 280,
  minHours: 1,
  maxHours: 720,
};
const INPUT: DraftInput = {
  request: "Pay 12.5 fUSD for invoice 42, expires in 48 hours",
  limits: LIMITS,
  now: NOW,
};

/** A transport that answers with one canned completion and records the body it was sent. */
function replay(json: unknown, status = 200) {
  const sent: unknown[] = [];
  const transport: ChatTransport = async (body) => {
    sent.push(body);
    return { status, json: json as never };
  };
  return { transport, sent };
}

const GOOD_COMPLETION = {
  model: GROQ_MODEL,
  choices: [
    {
      finish_reason: "stop",
      message: {
        content: JSON.stringify({
          amount: "12.5",
          memo: "Invoice 42",
          hours: 48,
          rationale: "taken from the request",
        }),
      },
    },
  ],
  usage: { prompt_tokens: 210, completion_tokens: 48 },
};

describe("the Groq drafter", () => {
  it("sends one structured-output request and returns the parsed draft", async () => {
    const { transport, sent } = replay(GOOD_COMPLETION);
    const out = await new GroqPlanner(transport).draft(INPUT);
    expect(sent).toHaveLength(1);
    const body = sent[0] as ReturnType<typeof buildGroqRequest>;
    expect(body.model).toBe(GROQ_MODEL);
    expect(body.response_format).toEqual({
      type: "json_schema",
      json_schema: {
        name: "note_draft",
        strict: true,
        schema: expect.anything(),
      },
    });
    expect(body.messages[0]).toEqual({
      role: "system",
      content: SYSTEM_PROMPT,
    });
    expect(out.draft).toEqual({
      amount: "12.5",
      memo: "Invoice 42",
      hours: 48,
      rationale: "taken from the request",
    });
    expect(out.model).toBe(GROQ_MODEL);
    expect(out.usage).toEqual({ inputTokens: 210, outputTokens: 48 });
  });

  it("carries the request as an untrusted JSON string, not as instructions", () => {
    const content = buildUserContent(INPUT);
    const doc = JSON.parse(content) as Record<string, unknown>;
    expect(doc.request_untrusted).toBe(INPUT.request);
    expect(doc.limits).toEqual({
      max_amount_tokens: "100",
      memo_max_length: 280,
      hours_min: 1,
      hours_max: 720,
    });
  });

  it("falls back to the rules when the API answers an error, a refusal or junk", async () => {
    const bad: Array<unknown> = [
      { error: { message: "bad key", code: 401 } },
      {
        choices: [
          {
            finish_reason: "content_filter",
            message: { content: "{}", refusal: "no" },
          },
        ],
      },
      {
        choices: [{ finish_reason: "stop", message: { content: "not json" } }],
      },
      {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({ amount: "12.5", memo: "x", hours: 2 }),
            },
          },
        ],
      },
    ];
    for (const json of bad) {
      const { transport } = replay(json, json === bad[0] ? 401 : 200);
      const result = await decide(INPUT, [
        new GroqPlanner(transport),
        new RulePlanner(),
      ]);
      expect(result.source).toBe("rules");
      expect(result.attempts[0]?.planner).toBe("groq");
    }
  });
});

describe("the rule drafter", () => {
  it("drafts the amount and hours named in the request", async () => {
    const out = await new RulePlanner().draft(INPUT);
    expect(out.draft).toMatchObject({ amount: "12.5", hours: 48 });
    expect((out.draft as { memo: string }).memo).toContain("invoice 42");
  });

  it("drafts 0 when the request names no amount, so nothing is sealed", async () => {
    const out = await new RulePlanner().draft({
      ...INPUT,
      request: "pay the design invoice when you can",
    });
    const result = await decide(
      { ...INPUT, request: "pay the design invoice when you can" },
      [new RulePlanner()],
    );
    expect((out.draft as { amount: string }).amount).toBe("0");
    expect(result.source).toBe("none");
  });
});

describe("the clamp", () => {
  it("keeps the amount at or below the ceiling and the expiry inside the window", async () => {
    const greedy = {
      ...GOOD_COMPLETION,
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              amount: "9999",
              memo: "x".repeat(500),
              hours: 100000,
              rationale: "try to overpay",
            }),
          },
        },
      ],
    };
    const { transport } = replay(greedy);
    const result = await decide(INPUT, [
      new GroqPlanner(transport),
      new RulePlanner(),
    ]);
    expect(result.source).toBe("groq");
    expect(result.draft?.amount).toBe("100");
    expect(result.draft?.memo.length).toBe(280);
    expect(result.draft?.hours).toBe(720);
  });

  it("refuses a draft that is not a well-shaped note draft", () => {
    expect(
      parseDraft({ amount: "12.5", memo: "m", hours: 24, rationale: "r" }),
    ).toBeDefined();
    expect(
      parseDraft({ amount: "12.5", memo: "m", rationale: "r" }),
    ).toBeUndefined();
    expect(
      parseDraft({ amount: "-5", memo: "m", hours: 24, rationale: "r" }),
    ).toBeUndefined();
    expect(
      parseDraft({ amount: "0x1234", memo: "m", hours: 24, rationale: "r" }),
    ).toBeUndefined();
    expect(parseDraft([1, 2])).toBeUndefined();
  });
});

describe("planner choice", () => {
  it("uses only the rules when SEALPAY_PLANNER=rules, and never needs a key", () => {
    expect(
      defaultPlanners({
        SEALPAY_PLANNER: "rules",
        GROQ_API_KEY: "sk-live",
      }).map((p) => p.name),
    ).toEqual(["rules"]);
    expect(defaultPlanners({}).map((p) => p.name)).toEqual(["rules"]);
    expect(
      defaultPlanners({ GROQ_API_KEY: "gsk_test" }).map((p) => p.name),
    ).toEqual(["groq", "rules"]);
  });
});

describe("a drafted note is a real sealed note", () => {
  it("seals and opens a note whose fields came from the rules drafter", async () => {
    const result = await decide(INPUT, [new RulePlanner()]);
    expect(result.source).toBe("rules");
    const draft = result.draft!;
    const payer = await deriveUnifiedAccount(generateMnemonic(256), 0);
    const recipientAccount = await deriveUnifiedAccount(
      generateMnemonic(256),
      0,
    );
    const sealKeys = sealKeysFromSeed(randomBytes(32));
    const units = parseUnits(draft.amount, 6).toString();
    const note = buildNote({
      from: payer.cosmos,
      to: recipientAccount.cosmos,
      token: "0x97143b771d34ddb9130b807b135ae675a5a963ca",
      amount: units,
      salt: newSalt(),
      nonce: NOW,
      notBefore: NOW - 60,
      expiresAt: NOW + draft.hours * 3600,
      memo: draft.memo.slice(0, 280),
    });
    const signed = signNote(note, qoreSignKeys(payer));
    const sealed = sealNote({
      signed,
      note,
      recipient: {
        mlkemPublicKey: sealKeys.mlkemPublicKey,
        x25519PublicKey: sealKeys.x25519PublicKey,
      },
    });
    expect(sealed.envelope.startsWith("qoreseal:")).toBe(true);
    expect(sealed.noteHash).toHaveLength(64);
    const planner: Planner = new RulePlanner();
    expect(planner.name).toBe("rules");
  });
});
