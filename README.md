# Sealpay

**A payment stays sealed until the right person opens it.** Sealpay encrypts payment instructions to a recipient's post-quantum key on QoreChain: the payer signs a `SealedNote` with ML-DSA-87, encrypts it with ML-KEM-1024 to the recipient's registered key, and escrows the amount under the hash of a random claim secret that lives only inside the envelope. Only the recipient can decrypt the note; only the named recipient can claim, and only by revealing that secret.

Entry in the **Encrypted Apps** category of QoreChain's _Build Before Q-Day_ fest, on the `qorechain-diana` testnet. Apache-2.0.

## The category's four requirements, and where to check them

| Requirement                               | What Sealpay does                                                                                                                                                                                                                                                                            | Where                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **ML-KEM-1024 encryption**                | QoreSeal hybrid envelopes (ML-KEM-1024 + X25519) carry the whole signed note, including the claim secret.                                                                                                                                                                                    | [`sender/note.ts`](sender/note.ts), [`recipient/inbox.ts`](recipient/inbox.ts)                                                         |
| **Registered recipient keys**             | The sender can resolve the recipient's registered ML-KEM key and validate its signed card against the keys on chain (`--chain --card`). The recipient's ML-DSA key is read from the `pqcKeyStatus` precompile and must be proven. The browser rehearsal uses local keys instead and says so. | [`sender/recipient.ts`](sender/recipient.ts), [`recipient/keysource.ts`](recipient/keysource.ts), [`docs/runbook.md`](docs/runbook.md) |
| **ML-DSA key binding**                    | A note is a qore-pq-kit `messaging` instruction signed with QoreSign (secp256k1 + ML-DSA-87). The recipient refuses anything without the ML-DSA layer, checks it against the payer's key as the chain reports it, and records its decision in a hash-chained ML-DSA-87-signed receipt log.   | [`recipient/inbox.ts`](recipient/inbox.ts), [`recipient/receipts.ts`](recipient/receipts.ts)                                           |
| **Client-side encryption and decryption** | The web app derives the keys, signs, seals, opens, verifies and produces claim calldata entirely in the browser. No plaintext note or secret is sent to a server.                                                                                                                            | [`apps/web/src/pages/`](apps/web/src/pages/)                                                                                           |

## Try it

Needs Node 22 and pnpm 10 (or 12).

```sh
pnpm install
pnpm test           # 11 offline tests, no key, no network
pnpm typecheck
pnpm demo           # a full note, then six refusals, with throwaway keys
pnpm web            # http://localhost:5173
```

The site has three pages:

- **`#/`** — what a sealed note is, how the seal works, the requirement mapping and the honest limits.
- **`#/create`** — make a throwaway payer and recipient in your browser, then sign and seal a payment. The page shows the QoreSeal envelope, its hash, the claim secret, the escrow deposit and the derived claim id and calldata.
- **`#/open`** — paste an envelope. The recipient opens it, verifies the payer's ML-DSA-87 signature, shows the decrypted note and signs a receipt. "Try a tampered note" and "Try a forged note" exercise the refusals; reopening the same envelope is refused as `REPLAYED`.

The browser identities are a **rehearsal**: keys are made locally from a throwaway recovery phrase; no key is registered on chain and no funds move. They exist so a judge can see real post-quantum encryption and verification without funding an account.

From a terminal, the same channel works with keys held outside the repository:

```sh
pnpm sender init                 # payer account in ~/.qore-sealpay/sender/
pnpm recipient init              # recipient account, QoreSeal + receipt keys
pnpm sender export-key payer.pq  # payer's ML-DSA-87 public key for the recipient
pnpm recipient public            # the recipient's public card for the payer
pnpm sender note recipient.json 10000000 --memo "Invoice 42" --out note.sealpay
pnpm sender draft recipient.json --max 100 --request "Pay 12.5 for invoice 42, 48 hours"
                                          # Groq (GROQ_API_KEY, or ~/.qore-sealpay/groq.env 0600)
                                          # drafts the fields; without a key the built-in
                                          # rules drafter answers. The amount is clamped to
                                          # --max, the recipient and token are fixed by the CLI.
pnpm recipient open note.sealpay --payer-key payer.pq --payer qor1…
pnpm recipient open note.sealpay --escrow 0x…   # chain key lookup + claim calldata
```

## How the seal works

```
 Payer                                                   Recipient
 ─────                                                   ─────────
 SealedNote v1 (canonical JSON)                          QoreSeal envelope
   amount, token, recipient, expiry, memo,               ── ML-KEM-1024 + X25519 ──▶ open with recipient key
   nonce, and a random 32-byte claim secret                    │
        │                                                       ▼
 QoreSign hybrid signature                              verify ML-DSA-87 against the
   secp256k1 + ML-DSA-87, bound to                       payer's key from pqcKeyStatus
   chain, purpose, payer, recipient, nonce                     │
        │                                                       ▼
 QoreSeal to recipient's registered key                refuse: forged, tampered, expired,
        │                                               replayed, misdirected, classical-only
        ▼                                                       │
 SealpayEscrow.deposit                                          ▼
   funds + keccak256(claimId, secret)                  claim(id, salt) → contract pays
   (chain sees the amount, not the secret)              only the named recipient
```

**Why the salt matters.** The contract stores only the hash of `claimId || salt`. The salt is inside the encrypted note, so presenting it proves the caller could decrypt the envelope. The contract sends the funds to the address named at deposit, not to `msg.sender`, so a stolen envelope plus a stolen salt cannot redirect the payment. The payer knows the salt too, but can only reclaim after expiry, via `refund`.

**Why the signature matters.** A QoreSeal envelope authenticates the recipient, not the payer. The payer's instruction is a hybrid-signed messaging instruction; the recipient checks its ML-DSA-87 layer against the key the chain reports for the payer. A classical-only signature, a signature from another account and a key that is not proven on chain are all refused.

## What is in this repository

| Path                                                                                                 | What it does                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`common/note.ts`](common/note.ts)                                                                   | SealedNote v1: strict fields, canonical encoding, hash.                                                                                                         |
| [`common/canonical.ts`](common/canonical.ts)                                                         | Canonical JSON: one encoding per value, so a signature over bytes is over the value.                                                                            |
| [`sender/note.ts`](sender/note.ts)                                                                   | Payer side: sign with QoreSign, seal with QoreSeal, generate the claim secret.                                                                                  |
| [`sender/account.ts`](sender/account.ts)                                                             | Payer's unified account and keys, held in a 0600 file outside the repo.                                                                                         |
| [`recipient/inbox.ts`](recipient/inbox.ts)                                                           | Recipient side: open and authenticate a note, with 14 stable refusal codes.                                                                                     |
| [`recipient/keysource.ts`](recipient/keysource.ts)                                                   | Payer's ML-DSA-87 key from the `pqcKeyStatus` precompile; fails closed.                                                                                         |
| [`recipient/memory-store.ts`](recipient/memory-store.ts), [`recipient/store.ts`](recipient/store.ts) | Replay memory: strictly increasing nonce per payer, in memory or a 0600 file.                                                                                   |
| [`recipient/receipts.ts`](recipient/receipts.ts)                                                     | Hash-chained, ML-DSA-87-signed log of every open and refusal.                                                                                                   |
| [`recipient/identity.ts`](recipient/identity.ts)                                                     | Recipient's QoreSeal and receipt keys; public card for payers.                                                                                                  |
| [`contracts/src/SealpayEscrow.sol`](contracts/src/SealpayEscrow.sol)                                 | Escrow: deposit under secret hash, claim by named recipient, refund after expiry. **Not deployed.**                                                             |
| [`contracts/test/SealpayEscrow.t.sol`](contracts/test/SealpayEscrow.t.sol)                           | 10 Foundry tests and one fuzz property against the contract.                                                                                                    |
| [`apps/web/`](apps/web/)                                                                             | Landing, payer and recipient pages; encryption, verification and calldata all client-side.                                                                      |
| [`test/sealpay.test.ts`](test/sealpay.test.ts)                                                       | 11 offline tests: schema, canonical encoding, replay, forgery, expiry, wrong recipient, key lookup, receipt tampering, escrow encoding, and a 200-run property. |
| [`scripts/demo.ts`](scripts/demo.ts)                                                                 | Whole flow with throwaway keys; seven scenes.                                                                                                                   |

## Tests and verification

```sh
pnpm test                  # 11 tests passed
pnpm typecheck             # clean
pnpm demo                  # seven scenes as expected
cd contracts && forge test # 10 tests passed
pnpm web:build             # production bundle builds
```

No test needs a key, funds or a network. The live chain paths (key registration and the KEM registry lookup) are documented in [`docs/runbook.md`](docs/runbook.md) but have **not** been exercised against the testnet by this build.

## Limits and status — read this before judging

- **The escrow contract is not deployed.** The amounts, claim ids and calldata shown by the site are derived correctly but cannot be sent on chain yet. Deployment is the next step.
- **The site's keys are a browser rehearsal**, not registered on chain. The `pqcKeyStatus` reader and the KEM-registry resolution are implemented for the CLI but only the rehearsal path has been run end to end.
- **The amount is not secret on chain.** The escrow sees it; only the note's memo and claim secret are encrypted. A confidential-payment variant would need hidden amounts (e.g. commitments with a range proof), which this entry does not claim.
- **The payer knows the claim secret** and can refund after expiry. Before expiry the contract pays only the named recipient.
- **QoreSeal 0.1.0 is a draft** pending external review, and the endpoints' TLS certificates are classical. See [`THREAT_MODEL.md`](THREAT_MODEL.md).

## Prior work and credits

Sealpay began as a copy of [Peal Bidder](https://github.com/Adityaakr/peal-bidder) (Apache-2.0) and was transformed into a different application: payments instead of auction bidding, a recipient-side channel instead of an agent mandate, an escrow contract instead of a spending rule, and new pages, tests and docs. The generic substrate that survived is the canonical-JSON and receipts-log shape and the pattern of using qore-pq-kit's `messaging` module; every domain file was rewritten. Thanks to its author for the architecture and the working kit integration. See [`AI_USAGE.md`](AI_USAGE.md) for how the transformation was done.

Kits used: [@qorechain/qoresign](https://www.npmjs.com/package/@qorechain/qoresign) 0.2.0 (hybrid signatures), [@qorechain/qoreseal](https://www.npmjs.com/package/@qorechain/qoreseal) 0.1.0 (ML-KEM-1024 envelopes), [@qorechain/pqc](https://www.npmjs.com/package/@qorechain/pqc) 0.2.3 (ML-DSA-87 receipts), [@qorechain/sdk](https://www.npmjs.com/package/@qorechain/sdk) 0.14.0 (unified accounts), [qore-pq-kit](https://github.com/Adityaakr/qore-pq-kit) `v0.4.0` (`messaging`), [viem](https://viem.sh), [Vite](https://vite.dev), [Vitest](https://vitest.dev), [fast-check](https://fast-check.dev), [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts/) and [Foundry](https://getfoundry.sh).

## Licence

Apache-2.0. See [LICENSE](LICENSE).
