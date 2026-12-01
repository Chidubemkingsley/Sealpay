/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * The payer's account: a QoreChain unified account, so one mnemonic gives both
 * the classical secp256k1 key and the ML-DSA-87 key that signs payment notes.
 * Mnemonics live outside the repository, in a 0600 file.
 */
import { classicalKeyFromPrivate, type ClassicalKey, type PqKeyPair } from "@qorechain/qoresign";
import { deriveUnifiedAccount, generateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { loadSecrets, writeSecrets } from "qore-pq-kit";
import { hexToBytes, type Hex } from "viem";

export interface AccountInfo {
  cosmos: string;
  evm: string;
}

export async function createAccount(path: string, label: string): Promise<AccountInfo> {
  const mnemonic = generateMnemonic(256);
  const acc = await deriveUnifiedAccount(mnemonic, 0);
  writeSecrets(
    path,
    { QORE_MNEMONIC: mnemonic, QOR_ADDRESS: acc.cosmos, EVM_ADDRESS: acc.evm },
    [
      `Sealpay ${label}, QoreChain testnet (qorechain-diana), created ${new Date().toISOString()}.`,
      "QORE_MNEMONIC restores both keys. Never commit or share this file.",
    ].join("\n"),
  );
  return { cosmos: acc.cosmos, evm: acc.evm };
}

export async function loadAccount(path: string): Promise<UnifiedAccount> {
  const s = loadSecrets(path);
  if (!s.QORE_MNEMONIC) throw new Error(`QORE_MNEMONIC missing in ${path}`);
  const acc = await deriveUnifiedAccount(s.QORE_MNEMONIC, 0);
  if (s.QOR_ADDRESS && s.QOR_ADDRESS !== acc.cosmos) throw new Error(`${path}: the mnemonic does not give ${s.QOR_ADDRESS}`);
  return acc;
}

export function accountAddress(path: string): AccountInfo {
  const s = loadSecrets(path);
  if (!s.QOR_ADDRESS || !s.EVM_ADDRESS) throw new Error(`QOR_ADDRESS or EVM_ADDRESS missing in ${path}`);
  return { cosmos: s.QOR_ADDRESS, evm: s.EVM_ADDRESS };
}

/** The account's keys in QoreSign's shape, for hybrid message signatures. */
export function qoreSignKeys(acc: UnifiedAccount): { address: string; classicalKey: ClassicalKey; pqKey: PqKeyPair } {
  return {
    address: acc.cosmos,
    classicalKey: classicalKeyFromPrivate(hexToBytes(acc.privateKey as Hex), "eth_secp256k1"),
    pqKey: { algorithmId: 1, publicKey: acc.pqc.publicKey, secretKey: acc.pqc.secretKey },
  };
}
