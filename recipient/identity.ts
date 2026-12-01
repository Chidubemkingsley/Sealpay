/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * The recipient's own keys: QoreSeal keys (to open payment envelopes) and an
 * ML-DSA-87 receipt key (to sign the log of what it opened). The recipient
 * makes them itself; a payer only ever sees their public halves.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { sealKeysFromSeed, type SealKeyPair } from "@qorechain/qoreseal";
import { loadSecrets, writeSecrets } from "qore-pq-kit";
import { loadAccount } from "../sender/account.ts";
import { generateReceiptKey, receiptKeyHash, type ReceiptKey } from "./receipts.ts";
import type { recipientPaths } from "../common/home.ts";

type Paths = ReturnType<typeof recipientPaths>;

export interface RecipientPublicInfo {
  v: 1;
  address: string;
  evm: string;
  mlkemPublicKey: string;
  x25519PublicKey: string;
  receiptPublicKey: string;
  receiptKeyHash: string;
}

export interface RecipientIdentity {
  address: string;
  evm: string;
  sealKeys: SealKeyPair;
  receiptKey: ReceiptKey;
  receiptKeyHash: string;
}

/** Make the recipient's keys once and write the public half for payers. */
export async function initRecipientKeys(paths: Paths): Promise<RecipientPublicInfo> {
  const acc = await loadAccount(paths.account);
  if (!existsSync(paths.keys)) {
    writeSecrets(
      paths.keys,
      { SEAL_SEED: bytesToHex(randomBytes(32)), RECEIPT_SEED: bytesToHex(randomBytes(32)) },
      [
        `Sealpay recipient keys, created ${new Date().toISOString()}.`,
        "SEAL_SEED opens notes sealed to this recipient; RECEIPT_SEED signs its receipts. Never share this file.",
      ].join("\n"),
    );
  }
  const id = await loadIdentity(paths);
  const info: RecipientPublicInfo = {
    v: 1,
    address: id.address,
    evm: id.evm,
    mlkemPublicKey: bytesToHex(id.sealKeys.mlkemPublicKey),
    x25519PublicKey: bytesToHex(id.sealKeys.x25519PublicKey),
    receiptPublicKey: bytesToHex(id.receiptKey.publicKey),
    receiptKeyHash: id.receiptKeyHash,
  };
  writeFileSync(paths.publicInfo, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o644 });
  return info;
}

export async function loadIdentity(paths: Paths): Promise<RecipientIdentity> {
  const acc = await loadAccount(paths.account);
  const s = loadSecrets(paths.keys);
  if (!s.SEAL_SEED || !s.RECEIPT_SEED) throw new Error(`${paths.keys} must set SEAL_SEED and RECEIPT_SEED`);
  const sealKeys = sealKeysFromSeed(hexToBytes(s.SEAL_SEED));
  const receiptKey = generateReceiptKey(hexToBytes(s.RECEIPT_SEED));
  return {
    address: acc.cosmos,
    evm: acc.evm,
    sealKeys,
    receiptKey,
    receiptKeyHash: receiptKeyHash(receiptKey.publicKey),
  };
}

const HEX = /^[0-9a-f]+$/;

/** Read and check a recipient's public info file (payer side). */
export function readPublicInfo(path: string): RecipientPublicInfo {
  const o = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const hex = (k: string, len: number) => {
    const v = o[k];
    if (typeof v !== "string" || !HEX.test(v) || v.length !== len * 2) throw new Error(`${path}: ${k} must be ${len} bytes of hex`);
    return v;
  };
  if (o.v !== 1 || typeof o.address !== "string" || typeof o.evm !== "string") throw new Error(`${path} is not recipient public info`);
  const info: RecipientPublicInfo = {
    v: 1,
    address: o.address,
    evm: o.evm,
    mlkemPublicKey: hex("mlkemPublicKey", 1568),
    x25519PublicKey: hex("x25519PublicKey", 32),
    receiptPublicKey: hex("receiptPublicKey", 2592),
    receiptKeyHash: hex("receiptKeyHash", 32),
  };
  if (receiptKeyHash(hexToBytes(info.receiptPublicKey)) !== info.receiptKeyHash) throw new Error(`${path}: receiptKeyHash does not match`);
  return info;
}
