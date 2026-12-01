/**
 * A payer and a recipient made in this browser from one throwaway recovery
 * phrase. Account 0 is the payer (signs notes with secp256k1 + ML-DSA-87);
 * account 1 is the recipient (opens notes with ML-KEM-1024, signs receipts).
 * This is a rehearsal: no funds move and no key is registered on chain. Keys
 * and the phrase stay in localStorage on this device.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { sealKeysFromSeed, type SealKeyPair } from "@qorechain/qoreseal";
import { deriveUnifiedAccount, generateMnemonic, validateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { hexToBytes } from "viem";
import { generateReceiptKey, type ReceiptKey } from "../../../recipient/receipts.ts";

const STORE = "sealpay.rehearsal.v1";

export interface Rehearsal {
  mnemonic: string;
  payer: UnifiedAccount;
  recipient: UnifiedAccount;
  payerClassical: ReturnType<typeof classicalKeyFromPrivate>;
  sealKeys: SealKeyPair;
  receiptKey: ReceiptKey;
}

function seed(label: string, privateKey: string): Uint8Array {
  return sha3_256(new Uint8Array([...utf8ToBytes(`sealpay/web/${label}/v1\n`), ...hexToBytes(privateKey as `0x${string}`)]));
}

export function savedMnemonic(): string | undefined {
  try {
    return localStorage.getItem(STORE) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function load(): Promise<Rehearsal | undefined> {
  const mnemonic = savedMnemonic();
  if (!mnemonic) return undefined;
  return fromMnemonic(mnemonic);
}

export async function create(): Promise<Rehearsal> {
  const mnemonic = generateMnemonic(256);
  localStorage.setItem(STORE, mnemonic);
  return fromMnemonic(mnemonic);
}

export async function fromMnemonic(phrase: string): Promise<Rehearsal> {
  const mnemonic = phrase.trim().split(/\s+/).join(" ");
  if (!validateMnemonic(mnemonic)) throw new Error("That is not a valid recovery phrase.");
  const [payer, recipient] = await Promise.all([deriveUnifiedAccount(mnemonic, 0), deriveUnifiedAccount(mnemonic, 1)]);
  if (!payer || !recipient) throw new Error("Could not derive the two accounts.");
  return {
    mnemonic,
    payer,
    recipient,
    payerClassical: classicalKeyFromPrivate(hexToBytes(payer.privateKey as `0x${string}`), "eth_secp256k1"),
    sealKeys: sealKeysFromSeed(seed("seal", recipient.privateKey)),
    receiptKey: generateReceiptKey(seed("receipt", recipient.privateKey)),
  };
}

export function forget(): void {
  localStorage.removeItem(STORE);
}
