/**
 * A payer and a recipient made in this browser from one throwaway recovery
 * phrase, now kept by the wallet layer: account 0 is the payer (signs notes with
 * secp256k1 + ML-DSA-87, deposits through an EVM window), account 1 is the
 * recipient (opens notes with ML-KEM-1024, signs receipts). The wallet store
 * owns the phrase and the on-chain status; this module is the shape the pages
 * consume. An older rehearsal stored under the previous key still loads.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { sealKeysFromSeed, type SealKeyPair } from "@qorechain/qoreseal";
import {
  deriveUnifiedAccount,
  generateMnemonic,
  validateMnemonic,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { hexToBytes } from "viem";
import {
  generateReceiptKey,
  type ReceiptKey,
} from "../../../recipient/receipts.ts";
import * as wallet from "./wallet/store.ts";
import {
  savedMnemonic as guestMnemonic,
  forget as forgetGuest,
  importMnemonic,
} from "./wallet/guest.ts";

const LEGACY_STORE = "sealpay.rehearsal.v1";

export interface Rehearsal {
  mnemonic: string;
  payer: UnifiedAccount;
  recipient: UnifiedAccount;
  payerClassical: ReturnType<typeof classicalKeyFromPrivate>;
  sealKeys: SealKeyPair;
  receiptKey: ReceiptKey;
}

function seed(label: string, privateKey: string): Uint8Array {
  return sha3_256(
    new Uint8Array([
      ...utf8ToBytes(`sealpay/web/${label}/v1\n`),
      ...hexToBytes(privateKey as `0x${string}`),
    ]),
  );
}

/** The phrase of whichever identity is live (the wallet's, or a legacy rehearsal's). */
export function savedMnemonic(): string | undefined {
  return guestMnemonic() ?? legacyMnemonic();
}

function legacyMnemonic(): string | undefined {
  try {
    return localStorage.getItem(LEGACY_STORE) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The live identity: the wallet's guest when there is one, else a legacy rehearsal. */
export async function load(): Promise<Rehearsal | undefined> {
  const guest = await wallet.ensureGuest();
  if (guest) {
    const mnemonic = guestMnemonic();
    if (!mnemonic)
      throw new Error("The guest account is missing its recovery phrase.");
    return {
      mnemonic,
      payer: guest.payer,
      recipient: guest.recipient,
      payerClassical: classicalKeyFromPrivate(
        hexToBytes(guest.payer.privateKey as `0x${string}`),
        "eth_secp256k1",
      ),
      sealKeys: guest.sealKeys,
      receiptKey: guest.receiptKey,
    };
  }
  const legacy = legacyMnemonic();
  return legacy ? fromMnemonic(legacy) : undefined;
}

export async function create(): Promise<Rehearsal> {
  await wallet.createGuest();
  const id = await load();
  if (!id) throw new Error("Could not create the guest account.");
  return id;
}

export async function fromMnemonic(phrase: string): Promise<Rehearsal> {
  const mnemonic = phrase.trim().split(/\s+/).join(" ");
  if (!validateMnemonic(mnemonic))
    throw new Error("That is not a valid recovery phrase.");
  const [payer, recipient] = await Promise.all([
    deriveUnifiedAccount(mnemonic, 0),
    deriveUnifiedAccount(mnemonic, 1),
  ]);
  if (!payer || !recipient)
    throw new Error("Could not derive the two accounts.");
  return {
    mnemonic,
    payer,
    recipient,
    payerClassical: classicalKeyFromPrivate(
      hexToBytes(payer.privateKey as `0x${string}`),
      "eth_secp256k1",
    ),
    sealKeys: sealKeysFromSeed(seed("seal", recipient.privateKey)),
    receiptKey: generateReceiptKey(seed("receipt", recipient.privateKey)),
  };
}

/** Import a phrase as the wallet's guest account (derivation is identical). */
export async function importGuest(phrase: string): Promise<Rehearsal> {
  await importMnemonic(phrase);
  const id = await load();
  if (!id) throw new Error("Could not import the recovery phrase.");
  return id;
}

export function forget(): void {
  forgetGuest();
  try {
    localStorage.removeItem(LEGACY_STORE);
  } catch {
    // nothing more stored
  }
}
