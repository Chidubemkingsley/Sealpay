/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * Where keys and state live: outside the repository, under
 * `~/.qore-sealpay/` (or `QORE_SEALPAY_HOME`). The sender and the recipient
 * are different people and different machines, so their folders never mix.
 */
import { homedir } from "node:os";
import { join } from "node:path";

export function sealpayHome(env: Record<string, string | undefined> = process.env): string {
  return env.QORE_SEALPAY_HOME?.trim() || join(homedir(), ".qore-sealpay");
}

export function senderPaths(home = sealpayHome()) {
  const dir = join(home, "sender");
  return {
    dir,
    /** The payer's QoreChain unified account (classical + ML-DSA-87). */
    account: join(dir, "account.env"),
    /** Sealed notes written by the payer, by nonce. */
    outbox: join(dir, "outbox"),
  };
}

export function recipientPaths(home = sealpayHome()) {
  const dir = join(home, "recipient");
  return {
    dir,
    /** The recipient's unified account mnemonic, 0600. */
    account: join(dir, "account.env"),
    /** Seeds of the recipient's QoreSeal keys and receipt key. */
    keys: join(dir, "keys.env"),
    /** Public halves, so a payer can seal to this recipient. */
    publicInfo: join(dir, "public.json"),
    /** The signed recipient card, verified against the keys registered on chain. */
    card: join(dir, "card.json"),
    /** Sealed notes waiting to be opened. */
    inbox: join(dir, "inbox"),
    /** Hash-chained, ML-DSA-87-signed log of every open/claim decision. */
    receipts: join(dir, "receipts.jsonl"),
    /** Highest accepted nonce per payer. */
    nonces: join(dir, "nonces.json"),
  };
}
