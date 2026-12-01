/**
 * The whole Sealpay flow with throwaway keys in memory: no chain, no funds.
 * One note opens, verifies and is receipted; six attacks are refused with a
 * stable code. Run with `pnpm demo`.
 */

import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";
import { sealKeysFromSeed } from "@qorechain/qoreseal";
import { envelopeToText } from "@qorechain/qoreseal";
import { signInstruction, sealInstruction } from "qore-pq-kit/messaging";
import { randomBytes } from "node:crypto";
import { buildNote } from "../common/note.ts";
import { newSalt, noteFields, sealNote, signNote } from "../sender/note.ts";
import { qoreSignKeys } from "../sender/account.ts";
import { openNote } from "../recipient/inbox.ts";
import { StaticPqKeySource } from "../recipient/keysource.ts";
import { MemoryMandateStore } from "../recipient/store.ts";
import { generateReceiptKey, MemorySink, ReceiptLog, verifyReceipts } from "../recipient/receipts.ts";

const now = () => 1_800_000_000; // a fixed clock: the demo is reproducible

async function account() {
  return deriveUnifiedAccount(generateMnemonic(256), 0);
}

function recipientFor(keys: ReturnType<typeof sealKeysFromSeed>) {
  return { mlkemPublicKey: keys.mlkemPublicKey, x25519PublicKey: keys.x25519PublicKey };
}

async function main(): Promise<void> {
  const payer = await account();
  const recipient = await account();
  const attacker = await account();
  const sealKeys = sealKeysFromSeed(randomBytes(32));
  const receiptKey = generateReceiptKey(randomBytes(32));
  const keys = new StaticPqKeySource().set(payer.cosmos, payer.pqc.publicKey);
  const store = new MemoryMandateStore();
  const identity = { address: recipient.cosmos, sealKeys };
  const deps = {
    network: { chainId: "qorechain-diana", evmChainId: 9800 },
    identity,
    keys,
    store,
    now,
  };

  const base = {
    from: payer.cosmos,
    to: recipient.cosmos,
    token: "0x97143b771d34ddb9130b807b135ae675a5a963ca",
    amount: "10000000",
    salt: newSalt(),
    nonce: 1,
    notBefore: now() - 60,
    expiresAt: now() + 3600,
    memo: "Invoice 42 — thank you",
  };
  const note = buildNote(base);
  const signed = signNote(note, qoreSignKeys(payer), new Date(now() * 1000));
  const { envelope, noteHash: hash } = sealNote({ signed, note, recipient: recipientFor(sealKeys) });

  const opened = await openNote(envelope, deps);
  if (!opened.ok) throw new Error(`the honest note was refused: ${opened.code} ${opened.message}`);
  console.log(`OPENED   ${opened.noteHash.slice(0, 16)}… amount ${opened.note.amount} memo "${opened.note.memo}"`);

  const sink = new MemorySink();
  const log = new ReceiptLog(sink, receiptKey, identity.address, now);
  log.append("note-opened", opened.noteHash, { amount: opened.note.amount, from: opened.note.from });
  const check = verifyReceipts(sink.read(), receiptKey.publicKey);
  console.log(`RECEIPT  ${check.ok ? `${check.count} line, ML-DSA-87 verified` : "FAILED"}`);

  const attacks: [string, string, () => Promise<unknown>][] = [];

  attacks.push(["REPLAYED", "the same note opened twice", () => openNote(envelope, deps)]);

  const forgedNote = buildNote({ ...base, nonce: 2, memo: "signed by someone else" });
  const attackerKeys = qoreSignKeys(attacker);
  const signedAsAttacker = signInstruction({
    fields: { ...noteFields(forgedNote, new Date(now() * 1000)), from: attacker.cosmos },
    classicalKey: attackerKeys.classicalKey,
    pqKey: attackerKeys.pqKey,
  });
  const forgedSigned = { ...signedAsAttacker, fields: { ...signedAsAttacker.fields, from: forgedNote.from } };
  const forged = envelopeToText(sealInstruction(forgedSigned, recipientFor(sealKeys), "hybrid"));
  attacks.push(["SIGNATURE_INVALID", "an attacker signs in the payer's name", () => openNote(forged, deps)]);

  const tampered = envelopeToText(
    sealInstruction(
      { ...signed, fields: { ...signed.fields, body: `{"amount":"99999999"}` } },
      recipientFor(sealKeys),
      "hybrid",
    ),
  );
  attacks.push(["SCHEMA_INVALID", "the signed note body is replaced", () => openNote(tampered, deps)]);

  const expiredNote = buildNote({ ...base, nonce: 3, notBefore: now() - 7200, expiresAt: now() - 60 });
  const expiredSigned = signNote(expiredNote, qoreSignKeys(payer), new Date((now() - 7200) * 1000));
  const expired = envelopeToText(sealInstruction(expiredSigned, recipientFor(sealKeys), "hybrid"));
  attacks.push(["EXPIRED", "the note is past its deadline", () => openNote(expired, deps)]);

  const otherKeys = sealKeysFromSeed(randomBytes(32));
  const misdirected = envelopeToText(sealInstruction(signed, recipientFor(otherKeys), "hybrid"));
  attacks.push(["SEAL_OPEN_FAILED", "the envelope is sealed to another recipient", () => openNote(misdirected, deps)]);

  const classical = envelopeToText(
    sealInstruction(
      { ...signed, signature: { ...signed.signature, signatureType: "secp256k1" } },
      recipientFor(sealKeys),
      "hybrid",
    ),
  );
  attacks.push(["SIGNATURE_NOT_PQ", "the ML-DSA layer is stripped", () => openNote(classical, deps)]);

  let failures = 0;
  for (const [want, description, run] of attacks) {
    const result = await run() as { ok: boolean; code?: string };
    const got = result.ok ? "ACCEPTED" : result.code;
    const good = got === want;
    if (!good) failures++;
    console.log(`${good ? "REFUSED" : "FAILED "}  ${want.padEnd(14)} ${description}: ${got}`);
  }
  console.log(failures === 0 ? "\nAll seven scenes behaved as expected." : `\n${failures} scene(s) failed.`);
  if (failures) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
