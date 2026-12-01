/**
 * Sealpay recipient CLI. Opening a note needs the recipient's ML-KEM-1024
 * decryption key; accepting it needs the payer's ML-DSA-87 key as registered
 * on chain (or, with `--payer-key`, a fixed key for offline rehearsals).
 */
import { readFileSync } from "node:fs";
import { hexToBytes } from "@noble/hashes/utils.js";
import { parseAddress } from "@qorechain/qoresign";
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbiParameters, type Address } from "viem";
import { network } from "../common/network.ts";
import { publicClient } from "../common/client.ts";
import { recipientPaths } from "../common/home.ts";
import { accountAddress, createAccount } from "../sender/account.ts";
import { initRecipientKeys, loadIdentity, readPublicInfo } from "./identity.ts";
import { ChainPqKeySource, StaticPqKeySource, type PqKeySource } from "./keysource.ts";
import { openNote } from "./inbox.ts";
import { FileSink } from "./receipt-file.ts";
import { ReceiptLog, verifyReceipts } from "./receipts.ts";
import { MemoryMandateStore } from "./store.ts";

const CLAIM_ABI = [{
  type: "function", name: "claim", stateMutability: "nonpayable",
  inputs: [{ name: "id", type: "bytes32" }, { name: "salt", type: "bytes32" }],
  outputs: [],
}] as const;

function usage(): never {
  console.error(`Sealpay recipient
  pnpm recipient init
  pnpm recipient address
  pnpm recipient public
  pnpm recipient open <envelope-file> [--payer-key file] [--escrow 0x...]
  pnpm recipient receipts <receipt-key-hex>`);
  process.exit(2);
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const paths = recipientPaths();
  if (!cmd) usage();

  if (cmd === "init") {
    const info = await createAccount(paths.account, "recipient");
    await initRecipientKeys(paths);
    console.log(`Recipient created: ${info.cosmos}\nEVM: ${info.evm}\nPublic card: ${paths.publicInfo}`);
    return;
  }
  if (cmd === "address") {
    console.log(accountAddress(paths.account));
    return;
  }
  if (cmd === "public") {
    console.log(JSON.stringify(readPublicInfo(paths.publicInfo), null, 2));
    return;
  }
  if (cmd === "receipts") {
    const key = args[0] ?? usage();
    const lines = readFileSync(paths.receipts, "utf8").split("\n").filter((l) => l.length > 0);
    console.log(JSON.stringify(verifyReceipts(lines, hexToBytes(key)), null, 2));
    return;
  }
  if (cmd !== "open") usage();

  const envelope = readFileSync(args[0] ?? usage(), "utf8");
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const net = network();
  const identity = await loadIdentity(paths);
  let keys: PqKeySource;
  const payerKeyFile = opt("payer-key");
  if (payerKeyFile) {
    const source = new StaticPqKeySource();
    // StaticPqKeySource needs an address; use the one in the note after decoding it below.
    const address = opt("payer");
    if (!address) throw new Error("--payer-key needs --payer <qor1 address>");
    source.set(address, hexToBytes(readFileSync(payerKeyFile, "utf8").trim()));
    keys = source;
  } else {
    keys = new ChainPqKeySource(publicClient(net));
  }

  const result = await openNote(envelope, {
    network: net,
    identity,
    keys,
    store: new MemoryMandateStore(),
    now: () => Math.floor(Date.now() / 1000),
  });
  if (!result.ok) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const log = new ReceiptLog(new FileSink(paths.receipts), identity.receiptKey, identity.address);
  log.append("note-opened", result.noteHash, { amount: result.note.amount, from: result.note.from, nonce: result.note.nonce });
  const escrow = opt("escrow");
  const out: Record<string, unknown> = {
    ok: true,
    note: result.note,
    noteHash: result.noteHash,
    receipt: log,
  };
  if (escrow) {
    // Every field of the id except the secret is public in the note; the salt
    // is revealed only now, after the envelope opened and the signature passed.
    const claimId = keccak256(
      encodeAbiParameters(parseAbiParameters(["address", "address", "address", "address", "uint256", "uint256"]), [
        escrow as Address,
        parseAddress(result.note.from).hex as Address,
        result.note.token as Address,
        identity.evm as Address,
        BigInt(result.note.amount),
        BigInt(result.note.nonce),
      ]),
    );
    out.claimId = claimId;
    out.claimCalldata = encodeFunctionData({
      abi: CLAIM_ABI,
      functionName: "claim",
      args: [claimId, `0x${result.note.salt}` as `0x${string}`],
    });
  }
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
