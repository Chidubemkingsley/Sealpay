/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * Payer side of the payment channel: a SealedNote is the body of a qore-pq-kit
 * `messaging` instruction, signed with QoreSign (secp256k1 + ML-DSA-87) and
 * sealed to the recipient with QoreSeal (ML-KEM-1024 + X25519).
 *
 * The envelope is bound to the recipient's address, the chain and the purpose,
 * so a note for one person on one chain cannot be opened or replayed elsewhere.
 */
import { bytesToHex } from "@noble/hashes/utils.js";
import { envelopeToText, type SealMode, type SealRecipient } from "@qorechain/qoreseal";
import type { ClassicalKey, PqKeyPair } from "@qorechain/qoresign";
import { isoSeconds, sealInstruction, signInstruction, type InstructionFields, type SignedInstruction } from "qore-pq-kit/messaging";
import { NOTE_PURPOSE, encodeNote, noteHash, type SealedNoteV1 } from "../common/note.ts";

export interface PayerKeys {
  address: string;
  classicalKey: ClassicalKey;
  pqKey: PqKeyPair;
}

export function noteFields(note: SealedNoteV1, issuedAt: Date = new Date()): InstructionFields {
  return {
    chainId: note.chainId,
    from: note.from,
    to: note.to,
    purpose: NOTE_PURPOSE,
    nonce: String(note.nonce),
    issuedAt: isoSeconds(issuedAt),
    expiresAt: isoSeconds(new Date(note.expiresAt * 1000)),
    body: encodeNote(note),
  };
}

/** Sign a note with the payer's classical and post-quantum keys. */
export function signNote(note: SealedNoteV1, payer: PayerKeys, issuedAt?: Date): SignedInstruction {
  if (note.from !== payer.address) throw new Error("the note names another payer");
  return signInstruction({ fields: noteFields(note, issuedAt), classicalKey: payer.classicalKey, pqKey: payer.pqKey });
}

/** Seal a signed note to the recipient's registered ML-KEM-1024 key. */
export function sealNote(args: {
  signed: SignedInstruction;
  note: SealedNoteV1;
  recipient: SealRecipient;
  mode?: SealMode;
}): { envelope: string; noteHash: string } {
  const { signed, note } = args;
  if (encodeNote(note) !== signed.fields.body) throw new Error("the signed instruction does not carry this note");
  const envelope = sealInstruction(signed, args.recipient, args.mode ?? "hybrid");
  return { envelope: envelopeToText(envelope), noteHash: noteHash(signed.fields.body) };
}

/** A fresh, unpredictable claim secret. The escrow holds its hash, the note holds the secret. */
export function newSalt(): string {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}
