/**
 * Sealpay payer CLI. Keys stay outside the repository; this process only
 * writes sealed envelopes and the public escrow calldata, and never holds the
 * recipient's decryption key.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbiParameters,
  parseUnits,
  type Address,
} from "viem";
import {
  buildNote,
  MAX_MEMO_LENGTH,
  MAX_LIFETIME_SECONDS,
} from "../common/note.ts";
import { network, FUSD, FUSD_DECIMALS } from "../common/network.ts";
import { senderPaths } from "../common/home.ts";
import {
  accountAddress,
  createAccount,
  loadAccount,
  qoreSignKeys,
} from "./account.ts";
import { newSalt, sealNote, signNote } from "./note.ts";
import { readPublicInfo } from "../recipient/identity.ts";
import { chainRecipient, offlineRecipient, readCard } from "./recipient.ts";
import { defaultPlanners, decide } from "./planner/index.ts";

const DEPOSIT_ABI = [
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "recipient", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "hash", type: "bytes32" },
      { name: "expiry", type: "uint256" },
    ],
    outputs: [{ name: "id", type: "bytes32" }],
  },
] as const;

function usage(): never {
  console.error(`Sealpay payer
  pnpm sender init
  pnpm sender address
  pnpm sender export-key <file>          write your ML-DSA-87 public key for a recipient
  pnpm sender note <recipient.json> <amount> [--nonce N] [--memo TEXT] [--hours H] [--token 0x...] [--out file] [--chain --card file]
  pnpm sender draft <recipient.json> --max <amount> --request "pay 12.5 for invoice 42, 48 hours"
                                         [--token 0x...] [--out file] [--chain --card file]
                                         draft with Groq when GROQ_API_KEY is set, else the built-in rules
  pnpm sender calldata <escrow> <recipient.json> <amount> <nonce> <salt> <expiry>   deposit calldata`);
  process.exit(2);
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const paths = senderPaths();
  if (!cmd) usage();

  if (cmd === "init") {
    const info = await createAccount(paths.account, "payer");
    console.log(`Payer created: ${info.cosmos}\nEVM: ${info.evm}`);
    return;
  }
  if (cmd === "address") {
    console.log(accountAddress(paths.account));
    return;
  }
  if (cmd === "export-key") {
    const file = args[0] ?? usage();
    const acc = await loadAccount(paths.account);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${bytesToHex(acc.pqc.publicKey)}\n`, { mode: 0o644 });
    console.log(`ML-DSA-87 public key written to ${file}`);
    return;
  }

  if (cmd === "calldata") {
    const escrow = args[0] ?? usage();
    const info = readPublicInfo(args[1] ?? usage());
    const amount = BigInt(args[2] ?? usage());
    const nonce = BigInt(args[3] ?? usage());
    const salt = args[4] ?? usage();
    const expiry = BigInt(args[5] ?? usage());
    const claimId = keccak256(
      encodeAbiParameters(
        parseAbiParameters([
          "address",
          "address",
          "address",
          "address",
          "uint256",
          "uint256",
        ]),
        [
          escrow as Address,
          accountAddress(paths.account).evm as Address,
          FUSD,
          info.evm as Address,
          amount,
          nonce,
        ],
      ),
    );
    const hash = keccak256(
      encodeAbiParameters(parseAbiParameters(["bytes32", "bytes32"]), [
        claimId,
        salt as `0x${string}`,
      ]),
    );
    const data = encodeFunctionData({
      abi: DEPOSIT_ABI,
      functionName: "deposit",
      args: [FUSD, info.evm as Address, amount, nonce, hash, expiry],
    });
    console.log(
      JSON.stringify({ escrow, claimId, secretHash: hash, data }, null, 2),
    );
    return;
  }

  const opt = (name: string, fallback?: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };

  /** Sign, seal and write one note. The caller has fixed every field already. */
  async function sealAndWrite(fields: {
    info: ReturnType<typeof readPublicInfo>;
    amount: string;
    memo: string;
    hours: number;
    token: string;
    out?: string;
    nonce?: number;
  }): Promise<void> {
    const acc = await loadAccount(paths.account);
    const now = Math.floor(Date.now() / 1000);
    const note = buildNote({
      from: acc.cosmos,
      to: fields.info.address,
      token: fields.token.toLowerCase(),
      amount: fields.amount,
      salt: newSalt(),
      nonce: fields.nonce ?? now,
      notBefore: now,
      expiresAt: now + fields.hours * 3600,
      memo: fields.memo,
    });
    const payer = qoreSignKeys(acc);
    const signed = signNote(note, payer);
    const useChain = args.includes("--chain");
    const cardPath = opt("card");
    const recipient = useChain
      ? await chainRecipient({
          rest: network().rest,
          chainId: network().chainId,
          info: fields.info,
          card: readCard(cardPath ?? `${paths.dir}/recipient-card.json`),
        })
      : offlineRecipient(fields.info);
    const { envelope, noteHash } = sealNote({ signed, note, recipient });
    const out = fields.out ?? `${paths.outbox}/${note.nonce}.sealpay`;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${envelope}\n`, { mode: 0o644 });
    console.log(
      JSON.stringify(
        {
          out,
          noteHash,
          nonce: note.nonce,
          amount: note.amount,
          expiresAt: note.expiresAt,
          salt: note.salt,
        },
        null,
        2,
      ),
    );
    console.error(
      "The salt is printed only to this terminal. Do not publish it: it is the claim secret.",
    );
  }

  if (cmd === "draft") {
    const info = readPublicInfo(args[0] ?? usage());
    const request = opt("request");
    const max = opt("max");
    if (!request || !max) usage();
    const token = (opt("token", FUSD) as string).toLowerCase();
    const maxUnits = parseUnits(max, FUSD_DECIMALS);
    if (maxUnits <= 0n) usage();
    const result = await decide(
      {
        request,
        limits: {
          maxAmount: max,
          tokenDecimals: FUSD_DECIMALS,
          recipient: info.address,
          memoMaxLength: MAX_MEMO_LENGTH,
          minHours: 1,
          maxHours: Math.floor(MAX_LIFETIME_SECONDS / 3600),
        },
        now: Math.floor(Date.now() / 1000),
      },
      defaultPlanners(),
    );
    for (const a of result.attempts) console.error(`${a.planner}: ${a.error}`);
    if (!result.draft) {
      console.error(
        "No planner produced a usable draft. Put the amount in the request, or use the note command.",
      );
      process.exit(1);
    }
    console.error(
      `Drafted by ${result.source}${result.model ? ` (${result.model})` : ""}: ${result.draft.rationale}`,
    );
    const units = parseUnits(result.draft.amount, FUSD_DECIMALS);
    if (units <= 0n || units > maxUnits) {
      console.error(
        "The draft's amount is outside the maximum. Nothing was sealed.",
      );
      process.exit(1);
    }
    await sealAndWrite({
      info,
      amount: units.toString(),
      memo: result.draft.memo,
      hours: result.draft.hours,
      token,
      out: opt("out"),
      nonce: Math.floor(Date.now() / 1000),
    });
    return;
  }

  if (cmd !== "note") usage();
  const info = readPublicInfo(args[0] ?? usage());
  const amount = args[1] ?? usage();
  const hours = Number(opt("hours", "24"));
  await sealAndWrite({
    info,
    amount,
    memo: opt("memo", "") ?? "",
    hours,
    token: (opt("token", FUSD) as string).toLowerCase(),
    out: opt("out"),
    nonce: Number(opt("nonce", String(Math.floor(Date.now() / 1000)))),
  });
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
