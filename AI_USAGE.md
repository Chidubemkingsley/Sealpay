# AI usage

This repository was written by an AI coding agent under one human's direction. This file records the workflow, what the agent produced, and what the human decided. It is also the entry's documentation for the **Best AI-Native Build** special award.

## The workflow

- **Human**: chose the concept (sealed payments), the category (Encrypted Apps), the name (Sealpay), and the session scope (working app + README + tests). Reviewed decisions throughout.
- **Agent**: read the fest rules and the QoreChain kit documentation, designed the payment channel, wrote every file (domain logic, escrow contract, browser app, CLI, tests, docs), then ran typecheck, unit tests, the offline demo, Foundry tests and the production build.
- The shipped product calls an AI model in one optional, clamped place: the note drafter (`sender/planner/`). `pnpm sender draft` turns a plain-language request into the fields of a note through Groq's OpenAI-compatible API with a JSON-schema structured output, and falls back to a deterministic rule drafter when the key is absent, the call fails, or the model returns something unusable. The model never sees a key, never chooses the recipient or the token, and its amount is clamped to the `--max` the payer fixed; tests and CI run with `SEALPAY_PLANNER=rules`, so no test or CI run calls a paid model or needs a key. All cryptography and verification happen locally in the CLI or the browser; the browser never holds a model key.

## What was built

- `common/note.ts` — the SealedNote v1 schema: a payment note with an amount and a 32-byte claim secret;
- `sender/` — payer keys, ML-DSA-87 signing, ML-KEM-1024 sealing, escrow calldata CLI, and the Groq note drafter;
- `recipient/` — recipient keys, QoreSeal opening, ML-DSA-87 verification, ML-DSA-87-signed hash-chained receipt log, claim calldata CLI;
- `contracts/src/SealpayEscrow.sol` — the on-chain escrow and its ten Foundry tests;
- `apps/web/` — a payer page, a recipient page and a landing page, all running the real post-quantum crypto in the browser;
- `test/sealpay.test.ts`, `test/planner.test.ts`, `scripts/demo.ts` and all documentation.

## Verification performed by the agent

- `pnpm typecheck` — clean.
- `pnpm test` — 20 tests passed, including a 200-run property over generated notes, a forgery/tamper/replay/expiry/wrong-recipient/key-unavailable matrix, and a drafter suite that checks the Groq request shape, the untrusted-request framing, the fallback to the rules, the clamp, and that a drafted note seals and opens end to end.
- `pnpm demo` — seven offline scenes: one honest open, one signed receipt, six refusals with their stable codes.
- `forge test` — 10 Solidity tests passed, including a fuzz property that the escrow pays only with the correct salt.
- `pnpm web:build` — production bundle built.

## Human decisions in this session

- Build sealed payments for the **Encrypted Apps** bounty.
- Prioritise a working app, README and tests over a video and a live testnet deployment.

## What is not done, stated plainly

- The escrow contract has not been deployed to the testnet, and no chain registration or registry lookup was exercised live.
- The browser identities are rehearsal keys; the hosted site sends no transaction and holds no funds.
- No video was produced in this session.
