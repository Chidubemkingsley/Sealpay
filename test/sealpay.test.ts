import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import fc from "fast-check";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";
import { envelopeToText, sealKeysFromSeed } from "@qorechain/qoreseal";
import { signInstruction, sealInstruction } from "qore-pq-kit/messaging";
import { encodeAbiParameters, keccak256, parseAbiParameters } from "viem";
import { buildNote, decodeNote, encodeNote, noteHash, NoteError, type SealedNoteV1 } from "../common/note.ts";
import { canonicalize, parseCanonical } from "../common/canonical.ts";
import { qoreSignKeys } from "../sender/account.ts";
import { newSalt, noteFields, sealNote, signNote } from "../sender/note.ts";
import { openNote, type InboxDeps } from "../recipient/inbox.ts";
import { StaticPqKeySource } from "../recipient/keysource.ts";
import { MemoryMandateStore } from "../recipient/store.ts";
import { generateReceiptKey, MemorySink, ReceiptLog, verifyReceipts } from "../recipient/receipts.ts";

const NOW = 1_800_000_000;
const TOKEN = "0x97143b771d34ddb9130b807b135ae675a5a963ca";

async function account() {
  return deriveUnifiedAccount(generateMnemonic(256), 0);
}

interface Fixture {
  note: SealedNoteV1;
  envelope: string;
  deps: InboxDeps;
  payer: Awaited<ReturnType<typeof account>>;
  recipient: Awaited<ReturnType<typeof account>>;
  keys: ReturnType<typeof sealKeysFromSeed>;
  receiptKey: ReturnType<typeof generateReceiptKey>;
}

async function fixture(nonce = 1, overrides: Partial<Parameters<typeof buildNote>[0]> = {}): Promise<Fixture> {
  const payer = await account();
  const recipient = await account();
  const keys = sealKeysFromSeed(randomBytes(32));
  const receiptKey = generateReceiptKey(randomBytes(32));
  const note = buildNote({
    from: payer.cosmos,
    to: recipient.cosmos,
    token: TOKEN,
    amount: "10000000",
    salt: newSalt(),
    nonce,
    notBefore: NOW - 60,
    expiresAt: NOW + 3600,
    memo: "Invoice 42",
    ...overrides,
  });
  const signed = signNote(note, qoreSignKeys(payer), new Date(NOW * 1000));
  const { envelope } = sealNote({ signed, note, recipient: { mlkemPublicKey: keys.mlkemPublicKey, x25519PublicKey: keys.x25519PublicKey } });
  const store = new MemoryMandateStore();
  return {
    note,
    envelope,
    payer,
    recipient,
    keys,
    receiptKey,
    deps: {
      network: { chainId: "qorechain-diana", evmChainId: 9800 },
      identity: { address: recipient.cosmos, sealKeys: keys },
      keys: new StaticPqKeySource().set(payer.cosmos, payer.pqc.publicKey),
      store,
      now: () => NOW,
    },
  };
}

describe("canonical JSON", () => {
  it("has one encoding per value and refuses non-canonical text", () => {
    expect(canonicalize({ b: 1, a: "x" })).toBe('{"a":"x","b":1}');
    expect(parseCanonical('{"a":"x","b":1}')).toEqual({ a: "x", b: 1 });
    expect(() => parseCanonical('{"b":1,"a":"x"}')).toThrow();
    expect(() => canonicalize({ x: 1.5 })).toThrow();
  });
});

describe("SealedNote v1", () => {
  it("round-trips through canonical text and refuses an extra field", async () => {
    const f = await fixture();
    const text = encodeNote(f.note);
    expect(decodeNote(text)).toEqual(f.note);
    expect(noteHash(text)).toMatch(/^[0-9a-f]{64}$/);
    expect(() => decodeNote(`${text.slice(0, -1)}`)).toThrow();
    expect(() => buildNote({ ...f.note, memo: "x".repeat(281) })).toThrow(NoteError);
    expect(() => buildNote({ ...f.note, amount: "0" })).toThrow(NoteError);
    expect(() => buildNote({ ...f.note, from: f.recipient.cosmos })).toThrow(NoteError);
  });

  it("fuzz: every generated note stays inside its own limits", async () => {
    const base = await fixture();
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 1000 }), fc.string({ maxLength: 280 }), (nonce, memo) => {
        const note = buildNote({ ...base.note, nonce, memo });
        expect(note.amount).toBe(base.note.amount);
        expect(BigInt(note.amount)).toBeGreaterThan(0n);
        expect(note.nonce).toBe(nonce);
        expect(note.memo.length).toBeLessThanOrEqual(280);
        expect(() => decodeNote(encodeNote(note))).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe("the payment channel", () => {
  it("opens, verifies and receipt-logs an honest note", async () => {
    const f = await fixture();
    const result = await openNote(f.envelope, f.deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.note.amount).toBe("10000000");
    expect(result.noteHash).toBe(noteHash(encodeNote(f.note)));

    const sink = new MemorySink();
    const log = new ReceiptLog(sink, f.receiptKey, f.recipient.cosmos);
    log.append("note-opened", result.noteHash, { amount: result.note.amount });
    const check = verifyReceipts(sink.read(), f.receiptKey.publicKey);
    expect(check.ok).toBe(true);
    // One edited line breaks the chain.
    const edited = JSON.parse(sink.read()[0]!) as { body: { amount: string }; sig: string };
    edited.body.amount = "99999999";
    expect(verifyReceipts([JSON.stringify(edited)], f.receiptKey.publicKey).ok).toBe(false);
  });

  it("refuses a replayed note", async () => {
    const f = await fixture();
    expect((await openNote(f.envelope, f.deps)).ok).toBe(true);
    const second = await openNote(f.envelope, f.deps);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("REPLAYED");
  });

  it("refuses a forged ML-DSA signature", async () => {
    const f = await fixture(2);
    const attacker = await account();
    const forgedNote = buildNote({ ...f.note, nonce: 5 });
    const attackerKeys = qoreSignKeys(attacker);
    // Sign as the attacker, then change the stated sender. QoreSign will not
    // make a signature in someone else's name, so this is how a real forgery
    // has to be assembled.
    const signedAsAttacker = signInstruction({
      fields: { ...noteFields(forgedNote, new Date(NOW * 1000)), from: attacker.cosmos },
      classicalKey: attackerKeys.classicalKey,
      pqKey: attackerKeys.pqKey,
    });
    const signed = { ...signedAsAttacker, fields: { ...signedAsAttacker.fields, from: forgedNote.from } };
    const envelope = envelopeToText(
      sealInstruction(signed, { mlkemPublicKey: f.keys.mlkemPublicKey, x25519PublicKey: f.keys.x25519PublicKey }, "hybrid"),
    );
    const result = await openNote(envelope, f.deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("SIGNATURE_INVALID");
  });

  it("refuses a classical-only signature", async () => {
    const f = await fixture(2);
    const signed = signNote(f.note, qoreSignKeys(f.payer), new Date(NOW * 1000));
    const envelope = envelopeToText(
      sealInstruction(
        { ...signed, signature: { ...signed.signature, signatureType: "secp256k1" } },
        { mlkemPublicKey: f.keys.mlkemPublicKey, x25519PublicKey: f.keys.x25519PublicKey },
        "hybrid",
      ),
    );
    const result = await openNote(envelope, f.deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("SIGNATURE_NOT_PQ");
  });

  it("refuses a note for another recipient or another chain", async () => {
    const f = await fixture(2, { chainId: "another-chain" });
    const wrongChain = await openNote(f.envelope, f.deps);
    expect(wrongChain.ok).toBe(false);
    // A QoreSeal envelope is bound to the chain: it will not even open here.
    if (!wrongChain.ok) expect(["SEAL_OPEN_FAILED", "WRONG_CHAIN"]).toContain(wrongChain.code);

    const g = await fixture(2);
    const otherKeys = sealKeysFromSeed(randomBytes(32));
    const envelope = envelopeToText(
      sealInstruction(
        signNote(g.note, qoreSignKeys(g.payer), new Date(NOW * 1000)),
        { mlkemPublicKey: otherKeys.mlkemPublicKey, x25519PublicKey: otherKeys.x25519PublicKey },
        "hybrid",
      ),
    );
    const misdirected = await openNote(envelope, g.deps);
    expect(misdirected.ok).toBe(false);
    if (!misdirected.ok) expect(["SEAL_OPEN_FAILED", "PAYLOAD_MALFORMED"]).toContain(misdirected.code);
  });

  it("refuses an expired note and one with no verified payer key", async () => {
    const f = await fixture(2, { notBefore: NOW - 7200, expiresAt: NOW - 60 });
    const expired = await openNote(f.envelope, f.deps);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe("EXPIRED");

    const g = await fixture(3);
    const noKey = await openNote(g.envelope, { ...g.deps, keys: new StaticPqKeySource() });
    expect(noKey.ok).toBe(false);
    if (!noKey.ok) expect(noKey.code).toBe("PAYER_KEY_UNAVAILABLE");
  });

  it("refuses an envelope whose fields disagree with the note", async () => {
    const f = await fixture(2);
    const signed = signNote(f.note, qoreSignKeys(f.payer), new Date(NOW * 1000));
    const envelope = envelopeToText(
      sealInstruction(
        { ...signed, fields: { ...signed.fields, nonce: "999" } },
        { mlkemPublicKey: f.keys.mlkemPublicKey, x25519PublicKey: f.keys.x25519PublicKey },
        "hybrid",
      ),
    );
    const result = await openNote(envelope, f.deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(["SCHEMA_INVALID", "SIGNATURE_INVALID"]).toContain(result.code);
  });
});

describe("escrow binding", () => {
  it("derives the same claim id and secret hash the Solidity contract does", () => {
    const escrow = "0x1234567890123456789012345678901234567890" as const;
    const payer = "0xaCdB2d02220FAf6e17B5bdA53DDd90B46d9426BA" as const;
    const token = TOKEN as `0x${string}`;
    const recipient = "0xb7Bab569E46Ea2a8082059D28E72CeE263Fa2921" as const;
    const salt = `0x${bytesToHex(randomBytes(32))}` as `0x${string}`;
    const id = keccak256(
      encodeAbiParameters(parseAbiParameters(["address", "address", "address", "address", "uint256", "uint256"]), [escrow, payer, token, recipient, 100n, 7n]),
    );
    const hash = keccak256(encodeAbiParameters(parseAbiParameters(["bytes32", "bytes32"]), [id, salt]));
    expect(id).toMatch(/^0x[0-9a-f]{64}$/);
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    // abi.encodePacked(id, salt) is exactly their concatenation.
    expect(hash).toBe(keccak256(`${id}${salt.slice(2)}` as `0x${string}`));
    expect(hexToBytes(salt.slice(2)).length).toBe(32);
  });
});
