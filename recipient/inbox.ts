/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * Recipient side of the payment channel: open a sealed note and only act on
 * it when every check passes. Every failure is closed and gets a stable code.
 *
 * Opening requires the recipient's ML-KEM-1024 decryption key. Verifying the
 * payer's signature requires the payer's ML-DSA-87 key *as the chain reports
 * it*, so a classical-only signature, a key from another account or a key
 that is not proven on chain cannot pass.
 */
import { envelopeFromText, isQoreSealError, type SealKeyPair } from "@qorechain/qoreseal";
import { InstructionRefused, isoSeconds, openInstruction, verifyInstruction, type SignedInstruction } from "qore-pq-kit/messaging";
import { MAX_LIFETIME_SECONDS, NOTE_PURPOSE, NoteError, decodeNote, noteHash, type SealedNoteV1 } from "../common/note.ts";
import type { Network } from "../common/network.ts";
import { PqKeyError, type PqKeySource } from "./keysource.ts";
import type { MandateStore } from "./memory-store.ts";

export type RefusalCode =
  | "ENVELOPE_MALFORMED"
  | "SEAL_OPEN_FAILED"
  | "PAYLOAD_MALFORMED"
  | "NOT_CANONICAL"
  | "SCHEMA_INVALID"
  | "WRONG_CHAIN"
  | "WRONG_RECIPIENT"
  | "WRONG_PAYER"
  | "SIGNATURE_NOT_PQ"
  | "PAYER_KEY_UNAVAILABLE"
  | "SIGNATURE_INVALID"
  | "NOT_YET_VALID"
  | "EXPIRED"
  | "REPLAYED";

export interface NoteRefusal {
  ok: false;
  code: RefusalCode;
  message: string;
  /** Present once the note text could be read; unauthenticated unless the code says otherwise. */
  noteHash?: string;
}

export interface AcceptedNote {
  ok: true;
  note: SealedNoteV1;
  /** Canonical text, exactly as signed. */
  text: string;
  noteHash: string;
  signed: SignedInstruction;
}

export interface RecipientIdentityInfo {
  address: string;
  sealKeys: SealKeyPair;
}

export interface InboxDeps {
  network: Pick<Network, "chainId" | "evmChainId">;
  identity: RecipientIdentityInfo;
  keys: PqKeySource;
  store: MandateStore;
  now: () => number;
}

/** A sealed note is about 12 KB of text; much larger is refused before decoding. */
export const MAX_ENVELOPE_TEXT = 256 * 1024;
const MAX_INSTRUCTION_LIFETIME = MAX_LIFETIME_SECONDS + 86_400;
const FIELDS = ["chainId", "from", "to", "purpose", "nonce", "issuedAt", "expiresAt", "body"] as const;

function refuse(code: RefusalCode, message: string, hash?: string): NoteRefusal {
  return hash === undefined ? { ok: false, code, message } : { ok: false, code, message, noteHash: hash };
}

function wellFormed(s: unknown): s is SignedInstruction {
  if (typeof s !== "object" || s === null) return false;
  const o = s as Record<string, unknown>;
  const f = o.fields as Record<string, unknown> | undefined;
  const sig = o.signature as Record<string, unknown> | undefined;
  if (o.version !== 1 || typeof f !== "object" || f === null || typeof sig !== "object" || sig === null) return false;
  if (!FIELDS.every((k) => typeof f[k] === "string")) return false;
  const classical = sig.classical as Record<string, unknown> | undefined;
  return (
    typeof sig.signatureType === "string" &&
    typeof classical === "object" &&
    classical !== null &&
    typeof classical.keyType === "string" &&
    typeof classical.publicKey === "string" &&
    typeof classical.signature === "string"
  );
}

/** Open and check a sealed payment note. On success its nonce is recorded. */
export async function openNote(envelopeText: string, deps: InboxDeps): Promise<AcceptedNote | NoteRefusal> {
  const { network, identity } = deps;

  if (envelopeText.length > MAX_ENVELOPE_TEXT) return refuse("ENVELOPE_MALFORMED", `the envelope is larger than ${MAX_ENVELOPE_TEXT} characters`);
  let envelope: Uint8Array;
  try {
    envelope = envelopeFromText(envelopeText.trim());
  } catch {
    return refuse("ENVELOPE_MALFORMED", "not a QoreSeal envelope");
  }

  let signed: unknown;
  try {
    signed = openInstruction({ envelope, keys: identity.sealKeys, chainId: network.chainId, to: identity.address, purpose: NOTE_PURPOSE });
  } catch (err) {
    if (err instanceof InstructionRefused) return refuse("PAYLOAD_MALFORMED", err.reason);
    const code = isQoreSealError(err) ? err.code : "UNKNOWN";
    return refuse("SEAL_OPEN_FAILED", `the envelope does not open for this recipient and purpose (${code})`);
  }
  if (!wellFormed(signed)) return refuse("PAYLOAD_MALFORMED", "the envelope does not hold a signed instruction");
  const f = signed.fields;
  const hash = noteHash(f.body);

  let note: SealedNoteV1;
  try {
    note = decodeNote(f.body);
  } catch (err) {
    if (err instanceof NoteError) return refuse(err.code, err.message, hash);
    throw err;
  }

  // The instruction's fields must say what the note inside says.
  if (
    f.purpose !== NOTE_PURPOSE ||
    f.chainId !== note.chainId ||
    f.from !== note.from ||
    f.to !== note.to ||
    f.nonce !== String(note.nonce) ||
    f.expiresAt !== isoSeconds(new Date(note.expiresAt * 1000))
  ) {
    return refuse("SCHEMA_INVALID", "the instruction's fields disagree with the note it carries", hash);
  }

  if (note.chainId !== network.chainId || note.evmChainId !== network.evmChainId) {
    return refuse("WRONG_CHAIN", `the note is for ${note.chainId}/${note.evmChainId}`, hash);
  }
  if (note.to !== identity.address) return refuse("WRONG_RECIPIENT", "the note names another recipient", hash);
  if (signed.signature.signatureType !== "ml-dsa-87-hybrid" || !signed.signature.pq) {
    return refuse("SIGNATURE_NOT_PQ", "the note is not signed with ML-DSA-87", hash);
  }

  let payerKey: Uint8Array;
  try {
    payerKey = await deps.keys.pqPublicKey(note.from);
  } catch (err) {
    const code = err instanceof PqKeyError ? err.code : "KEY_UNAVAILABLE";
    return refuse("PAYER_KEY_UNAVAILABLE", `the payer's ML-DSA-87 key cannot be read from the chain (${code})`, hash);
  }

  const now = deps.now();
  try {
    verifyInstruction(signed, payerKey, {
      chainId: network.chainId,
      to: identity.address,
      purpose: NOTE_PURPOSE,
      from: note.from,
      now: new Date(now * 1000),
      maxLifetimeSeconds: MAX_INSTRUCTION_LIFETIME,
    });
  } catch (err) {
    const reason = err instanceof InstructionRefused ? err.reason : (err as Error).message;
    if (reason.startsWith("bad signature")) return refuse("SIGNATURE_INVALID", `the payer's signature does not verify (${reason})`, hash);
    if (reason.startsWith("expired")) return refuse("EXPIRED", `the note ${reason}`, hash);
    if (reason.startsWith("issued in the future")) return refuse("NOT_YET_VALID", `the note was ${reason}`, hash);
    return refuse("SCHEMA_INVALID", reason, hash);
  }

  // From here on the note is authenticated.
  if (now < note.notBefore) return refuse("NOT_YET_VALID", `the note starts at ${note.notBefore}`, hash);
  if (now >= note.expiresAt) return refuse("EXPIRED", `the note expired at ${note.expiresAt}`, hash);

  const accepted = await deps.store.acceptNonce(note.from, note.nonce, hash);
  if (!accepted) return refuse("REPLAYED", `nonce ${note.nonce} is not above the last accepted nonce`, hash);

  return { ok: true, note, text: f.body, noteHash: hash, signed };
}
