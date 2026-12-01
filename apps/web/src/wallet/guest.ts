/**
 * guest.ts - a testnet payer and recipient, made in this browser.
 *
 * Adapted from Peal Bidder's guest account (`apps/web/src/wallet/guest.ts`):
 * a fresh 24-word mnemonic from the browser's random source, kept in this
 * browser's storage only, with both keys (secp256k1 and ML-DSA-87) derived by
 * @qorechain/sdk.
 *
 * For Sealpay the two accounts are the two sides of a payment. Account 0 is the
 * payer: it signs notes with secp256k1 + ML-DSA-87 and, once its key is
 * registered and an EVM window is open, can call the escrow's deposit. Account 1
 * is the recipient: it opens notes with the ML-KEM-1024 keys derived here and
 * signs receipts with the receipt key derived here, so restoring the phrase
 * restores the recipient's seal keys and its receipts key.
 *
 * Testnet only, for trying the app: the page warns, offers a backup, and can
 * forget it.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { evmWindowCost } from "@qorechain/evm";
import { sealKeysFromSeed, type SealKeyPair } from "@qorechain/qoreseal";
import {
  buildRegisterPqcKeyMsg,
  fetchEvmWindow,
  fetchPqcStatus,
  isRegisteredPqcKey,
  signProofOfPossession,
  verifyProofOfPossession,
  deriveUnifiedAccount,
  generateMnemonic,
  validateMnemonic,
  EthNativeSigner,
  openEvmWindowMsg,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { StargateClient } from "@cosmjs/stargate";
import { type Hex } from "viem";
import { CHAIN_ID, FUSD, FUSD_DENOM, MAX_FEE_PER_GAS, NATIVE_FEE, REST, COMET_RPC } from "../config.ts";
import { erc20Balance, rest } from "../chain.ts";
import { generateReceiptKey, type ReceiptKey } from "../../../../recipient/receipts.ts";

const STORE = "sealpay.guest.v1";

export interface GuestStatus {
  evm: string;
  cosmos: string;
  /** Native balance in uqor. */
  uqor: bigint;
  /** fUSD held as the bank coin (how the faucet pays it). */
  fusdBank: bigint;
  /** fUSD held as the ERC-20 (what the escrow takes). */
  fusdErc20: bigint;
  keyRegistered: boolean;
  keyIsOurs: boolean;
  /** Whether the account's EVM authorisation window is live right now. */
  evmWindowOpen: boolean;
}

export interface Guest {
  payer: UnifiedAccount;
  recipient: UnifiedAccount;
  /** The recipient's QoreSeal keys, derived from account 1's private key. */
  sealKeys: SealKeyPair;
  /** The recipient's standalone ML-DSA-87 receipt key. */
  receiptKey: ReceiptKey;
}

type Log = (line: string) => void;

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function savedMnemonic(): string | undefined {
  try {
    return storage()?.getItem(STORE) ?? undefined;
  } catch {
    return undefined;
  }
}

function seed(label: string, privateKey: string): Uint8Array {
  return sha3_256(new Uint8Array([...utf8ToBytes(`sealpay/web/${label}/v1\n`), ...hexToBytes(privateKey as Hex)]));
}

function hexToBytes(hex: string): Uint8Array {
  const b = hex.replace(/^0x/, "");
  const out = new Uint8Array(b.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(b.slice(i * 2, i * 2 + 2), 16);
  return out;
}

let cached: { mnemonic: string; guest: Guest } | undefined;

export async function load(): Promise<Guest | undefined> {
  const m = savedMnemonic();
  if (!m) return undefined;
  if (cached?.mnemonic === m) return cached.guest;
  const [payer, recipient] = await Promise.all([deriveUnifiedAccount(m, 0), deriveUnifiedAccount(m, 1)]);
  const guest = {
    payer,
    recipient,
    sealKeys: sealKeysFromSeed(seed("seal", recipient.privateKey)),
    receiptKey: generateReceiptKey(seed("receipt", recipient.privateKey)),
  };
  cached = { mnemonic: m, guest };
  return guest;
}

export async function create(): Promise<Guest> {
  storage()?.setItem(STORE, generateMnemonic(256));
  return (await load())!;
}

export async function importMnemonic(m: string): Promise<Guest> {
  const words = m.trim().split(/\s+/).join(" ");
  if (!validateMnemonic(words)) throw new Error("That is not a valid recovery phrase.");
  storage()?.setItem(STORE, words);
  return (await load())!;
}

export function forget(): void {
  storage()?.removeItem(STORE);
  cached = undefined;
}

// ---------------------------------------------------------------- reading

export async function status(acc: UnifiedAccount): Promise<GuestStatus> {
  const [bal, pqc, erc, window] = await Promise.all([
    rest<{ balances: { denom: string; amount: string }[] }>(`/cosmos/bank/v1beta1/balances/${acc.cosmos}`),
    fetchPqcStatus({ rest: REST, address: acc.cosmos }),
    erc20Balance(FUSD, acc.evm).catch(() => 0n),
    fetchEvmWindow({ rest: REST, address: acc.cosmos }).catch(() => undefined),
  ]);
  const coin = (d: string) => BigInt(bal?.balances.find((b) => b.denom === d)?.amount ?? "0");
  return {
    evm: acc.evm,
    cosmos: acc.cosmos,
    uqor: coin("uqor"),
    fusdBank: coin(FUSD_DENOM),
    fusdErc20: erc,
    keyRegistered: pqc.registered,
    keyIsOurs: pqc.registered ? isRegisteredPqcKey(pqc, acc.pqc.publicKey) !== false : false,
    evmWindowOpen: window?.found === true && window.live === true,
  };
}

// ---------------------------------------------------------------- native (hybrid-signed) transactions

async function broadcast(
  acc: UnifiedAccount,
  messages: { typeUrl: string; value: unknown }[],
  mode: "hybrid" | "classical" = "hybrid",
) {
  const a = await rest<{ account?: Record<string, unknown> }>(`/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  const base = (a?.account?.base_account ?? a?.account ?? {}) as Record<string, string>;
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const transport = await StargateClient.connect(COMET_RPC);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber: BigInt(base.account_number ?? "0"),
      sequence: BigInt(base.sequence ?? "0"),
      fee: NATIVE_FEE,
      messages: messages as never,
    });
    if (res.code !== 0) throw new Error(`transaction ${res.transactionHash} failed (code ${res.code}): ${res.rawLog ?? ""}`);
    return res.transactionHash as string;
  } finally {
    transport.disconnect();
  }
}

/** Register the payer's ML-DSA-87 key with a proof of possession (the one message the chain takes classically signed). */
export async function registerKey(acc: UnifiedAccount, log: Log): Promise<string | undefined> {
  const st = await status(acc);
  if (st.keyRegistered) {
    if (!st.keyIsOurs) throw new Error("A different post-quantum key is registered for this account.");
    log("Your ML-DSA-87 key is already on chain.");
    return undefined;
  }
  if (st.uqor < 300_000n) throw new Error("The account needs a little test QOR first (about 0.3) to pay for registering its key.");
  log("Registering your ML-DSA-87 key on chain…");
  const proof = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
  if (!verifyProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, publicKey: acc.pqc.publicKey, proof })) {
    throw new Error("The proof of possession does not verify locally; not sending.");
  }
  const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: proof });
  const tx = await broadcast(acc, [msg], "classical");
  log(`Key registered (tx ${tx.slice(0, 10)}…).`);
  return tx;
}

/** The EVM window the payer needs before the escrow's `deposit` will go through. */
export const WINDOW = { blocks: 300, maxTxs: 10, gasPerTx: 300_000n, maxFeePerGas: MAX_FEE_PER_GAS } as const;

function windowMaxValue(): bigint {
  return evmWindowCost({ gas: WINDOW.gasPerTx, maxFeePerGas: WINDOW.maxFeePerGas, value: 0n }) * BigInt(WINDOW.maxTxs);
}

/** Open an unscoped EVM authorisation window (300 blocks, 10 txs), hybrid-signed. */
export async function openEvmWindow(acc: UnifiedAccount, log: Log): Promise<string> {
  const maxValue = windowMaxValue();
  const st = await status(acc);
  if (st.evmWindowOpen) {
    log("An EVM window is already live for this account.");
    return "";
  }
  if (st.uqor < maxValue) throw new Error(`The window locks ${maxValue} uqor; fund the account first.`);
  log(`Opening an EVM window (${WINDOW.blocks} blocks, ${WINDOW.maxTxs} txs)…`);
  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks: WINDOW.blocks,
    maxTxs: WINDOW.maxTxs,
    maxValue,
    // no allowedTargets: unscoped, so the escrow's address is not pinned
  });
  const tx = await broadcast(acc, [msg], "hybrid");
  log(`Window opened (tx ${tx.slice(0, 10)}…), enough for ${WINDOW.maxTxs} deposits.`);
  return tx;
}
