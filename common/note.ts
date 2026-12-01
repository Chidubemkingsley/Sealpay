/**
 * SealedNote v1: one payment instruction from a payer to a recipient.
 *
 * The note is the body of a qore-pq-kit `messaging` instruction: hybrid-signed
 * (secp256k1 + ML-DSA-87) by the payer, sealed (QoreSeal, ML-KEM-1024 +
 * X25519) to the recipient's registered ML-KEM-1024 key. Only the recipient
 * can open it. The `salt` inside the note is the claim secret: the payer
 * escrows the amount under its hash, and the escrow pays out only to the
 * named recipient who can show the salt from the opened envelope.
 *
 * Canonical JSON means one encoding per value, so the signature is over the
 * value, not over a particular set of bytes.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { parseAddress } from "@qorechain/qoresign";
import { canonicalize, parseCanonical } from "./canonical.ts";
import { TESTNET_CHAIN_ID, TESTNET_EVM_CHAIN_ID } from "./network.ts";

export const NOTE_TYPE = "SealedNote";
export const NOTE_VERSION = 1;
/** The instruction purpose a payment note travels under (qore-pq-kit `messaging`). */
export const NOTE_PURPOSE = "sealpay/note/v1";

export const MAX_MEMO_LENGTH = 280;
export const MAX_LIFETIME_SECONDS = 30 * 24 * 3600;
const UINT256_MAX = (1n << 256n) - 1n;

export interface SealedNoteV1 {
  type: typeof NOTE_TYPE;
  version: typeof NOTE_VERSION;
  chainId: string;
  evmChainId: number;
  /** `qor1` address of the payer: the signer of the note. */
  from: string;
  /** `qor1` address of the only recipient the envelope opens for. */
  to: string;
  /** Lower-case 0x address of the escrowed ERC-20 token. */
  token: string;
  /** Amount in base units, as a decimal string (may exceed 2^53). */
  amount: string;
  /** 32 random bytes, hex. The claim secret, known only to the recipient after opening. */
  salt: string;
  /** Strictly increasing per payer; an older note cannot be replayed. */
  nonce: number;
  /** Unix seconds; the note is refused before this time. */
  notBefore: number;
  /** Unix seconds; the escrow can be refunded after this time. */
  expiresAt: number;
  /** A short, untrusted description from the payer. Never an instruction. */
  memo: string;
}

export type NoteErrorCode = "SCHEMA_INVALID" | "NOT_CANONICAL";

export class NoteError extends Error {
  override name = "NoteError";
  constructor(
    readonly code: NoteErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const KEYS: readonly (keyof SealedNoteV1)[] = [
  "type",
  "version",
  "chainId",
  "evmChainId",
  "from",
  "to",
  "token",
  "amount",
  "salt",
  "nonce",
  "notBefore",
  "expiresAt",
  "memo",
];

const HEX_ADDRESS = /^0x[0-9a-f]{40}$/;
const DECIMAL = /^(0|[1-9][0-9]{0,77})$/;
const HEX32 = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new NoteError("SCHEMA_INVALID", message);
}

function qorAddress(field: string, v: unknown): string {
  if (typeof v !== "string") fail(`${field} must be a qor1 address`);
  let bech32: string;
  try {
    bech32 = parseAddress(v).bech32;
  } catch {
    fail(`${field} must be a qor1 address`);
  }
  if (bech32 !== v) fail(`${field} must be a lower-case qor1 address`);
  return v;
}

function int(field: string, v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) {
    fail(`${field} must be an integer in [${min}, ${max}]`);
  }
  return v;
}

/** Check every field of a parsed note. Throws `NoteError("SCHEMA_INVALID")`. */
export function validateNote(value: unknown): SealedNoteV1 {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail("note must be an object");
  const m = value as Record<string, unknown>;
  const keys = Object.keys(m).sort();
  const expected = [...KEYS].sort();
  if (keys.length !== expected.length || keys.some((k, i) => k !== expected[i])) {
    fail(`note must have exactly the fields ${expected.join(", ")}`);
  }
  if (m.type !== NOTE_TYPE) fail(`type must be ${NOTE_TYPE}`);
  if (m.version !== NOTE_VERSION) fail(`version must be ${NOTE_VERSION}`);
  if (typeof m.chainId !== "string" || m.chainId.length === 0 || m.chainId.length > 64) fail("chainId must be a string");
  int("evmChainId", m.evmChainId, 1, Number.MAX_SAFE_INTEGER);
  const from = qorAddress("from", m.from);
  const to = qorAddress("to", m.to);
  if (from === to) fail("payer and recipient must be different accounts");
  if (typeof m.token !== "string" || !HEX_ADDRESS.test(m.token)) fail("token must be a lower-case 0x address");
  if (typeof m.amount !== "string" || !DECIMAL.test(m.amount)) fail("amount must be a decimal string");
  if (BigInt(m.amount) > UINT256_MAX) fail("amount exceeds uint256");
  if (BigInt(m.amount) === 0n) fail("amount must be positive");
  if (typeof m.salt !== "string" || !HEX32.test(m.salt)) fail("salt must be 32 bytes of lower-case hex");
  const nonce = int("nonce", m.nonce, 1, Number.MAX_SAFE_INTEGER);
  const notBefore = int("notBefore", m.notBefore, 0, Number.MAX_SAFE_INTEGER);
  const expiresAt = int("expiresAt", m.expiresAt, 0, Number.MAX_SAFE_INTEGER);
  if (expiresAt <= notBefore) fail("expiresAt must be after notBefore");
  if (expiresAt - notBefore > MAX_LIFETIME_SECONDS) fail("a note may last at most 30 days");
  if (typeof m.memo !== "string" || m.memo.length > MAX_MEMO_LENGTH) fail(`memo must be at most ${MAX_MEMO_LENGTH} characters`);
  return m as unknown as SealedNoteV1;
}

/** Fill in the constant fields and normalise addresses, then validate. */
export function buildNote(
  fields: Omit<SealedNoteV1, "type" | "version" | "chainId" | "evmChainId"> &
    Partial<Pick<SealedNoteV1, "chainId" | "evmChainId">>,
): SealedNoteV1 {
  return validateNote({
    type: NOTE_TYPE,
    version: NOTE_VERSION,
    chainId: fields.chainId ?? TESTNET_CHAIN_ID,
    evmChainId: fields.evmChainId ?? TESTNET_EVM_CHAIN_ID,
    from: fields.from,
    to: fields.to,
    token: fields.token.toLowerCase(),
    amount: fields.amount,
    salt: fields.salt.toLowerCase(),
    nonce: fields.nonce,
    notBefore: fields.notBefore,
    expiresAt: fields.expiresAt,
    memo: fields.memo,
  });
}

export function encodeNote(note: SealedNoteV1): string {
  return canonicalize(validateNote(note));
}

/** Parse canonical note text; refuse non-canonical text or a bad field. */
export function decodeNote(text: string): SealedNoteV1 {
  let value: unknown;
  try {
    value = parseCanonical(text);
  } catch (err) {
    throw new NoteError("NOT_CANONICAL", (err as Error).message);
  }
  return validateNote(value);
}

/** Hex SHA3-256 of the canonical text: the note's identity in receipts and logs. */
export function noteHash(text: string): string {
  return bytesToHex(sha3_256(utf8ToBytes(text)));
}
