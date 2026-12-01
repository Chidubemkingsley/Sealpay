/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * Whom the payer seals a note to.
 *
 * On chain: the recipient's ML-KEM-1024 key as registered, and its X25519 key
 * from a recipient card verified against both of the recipient's registered
 * keys (QoreSeal `resolveRecipient`). Offline: the keys in `public.json`,
 * which nothing on chain vouches for.
 */
import { readFileSync } from "node:fs";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { RecipientCard, SealRecipient } from "@qorechain/qoreseal";
import { resolveRecipient } from "@qorechain/qoreseal/network";
import { readPublicInfo, type RecipientPublicInfo } from "../recipient/identity.ts";

export function readCard(path: string): RecipientCard {
  return JSON.parse(readFileSync(path, "utf8")) as RecipientCard;
}

export function offlineRecipient(info: RecipientPublicInfo): SealRecipient {
  return { mlkemPublicKey: hexToBytes(info.mlkemPublicKey), x25519PublicKey: hexToBytes(info.x25519PublicKey) };
}

/** Resolve and check a recipient's keys against the chain before sealing to them. */
export async function chainRecipient(args: {
  rest: string;
  chainId: string;
  info: RecipientPublicInfo;
  card: RecipientCard;
}): Promise<SealRecipient> {
  const { info, card } = args;
  if (card.address !== info.address) throw new Error("the card belongs to another account");
  if (card.x25519PublicKey !== info.x25519PublicKey) throw new Error("the card's X25519 key is not the one in public.json");
  if (card.mlkemKeySha3 !== bytesToHex(sha3_256(hexToBytes(info.mlkemPublicKey)))) {
    throw new Error("the card's ML-KEM key is not the one in public.json");
  }
  return resolveRecipient({ rest: args.rest, chainId: args.chainId, address: info.address, card });
}

export function loadRecipient(path: string): RecipientPublicInfo {
  return readPublicInfo(path);
}
