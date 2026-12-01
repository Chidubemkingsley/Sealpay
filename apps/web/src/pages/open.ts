/**
 * Sealpay. Adapted from an earlier Apache-2.0 project; see NOTICE.
 */
/** The recipient's page: open, verify, receipt and (in rehearsal) claim. */
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { envelopeToText } from "@qorechain/qoreseal";
import {
  encodeAbiParameters,
  encodeFunctionData,
  hexToBytes,
  isAddress,
  keccak256,
  parseAbiParameters,
  type Address,
} from "viem";
import { h } from "../ui.ts";
import { CHAIN_ID, EVM_CHAIN_ID, FUSD, NOTE_PURPOSE } from "../config.ts";
import { openNote, type NoteRefusal } from "../../../../recipient/inbox.ts";
import { StaticPqKeySource } from "../../../../recipient/keysource.ts";
import { MemoryMandateStore } from "../../../../recipient/memory-store.ts";
import {
  ReceiptLog,
  MemorySink,
  verifyReceipts,
} from "../../../../recipient/receipts.ts";
import { buildNote } from "../../../../common/note.ts";
import { newSalt, noteFields } from "../../../../sender/note.ts";
import { signInstruction, sealInstruction } from "qore-pq-kit/messaging";
import { create, load, type Rehearsal } from "../identity.ts";
import * as wallet from "../wallet/store.ts";

const CLAIM_ABI = [
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "bytes32" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [],
  },
] as const;

export function openPage(): HTMLElement {
  const root = h("section.page-wrap");
  const status = h("div.status-line", "Loading your browser keys…");
  const report = h("div.result-stack");
  const input = h("textarea.envelope", {
    rows: "7",
    placeholder: "Paste a qoreseal: envelope created by the payer…",
  }) as HTMLTextAreaElement;
  const escrow = h("input", {
    type: "text",
    placeholder: "0x… deployed SealpayEscrow address",
    spellcheck: "false",
  }) as HTMLInputElement;
  let rehearsal: Rehearsal | undefined;
  let store = new MemoryMandateStore();
  const sink = new MemorySink();
  let receiptLog: ReceiptLog | undefined;

  function showRefusal(r: NoteRefusal): void {
    report.replaceChildren(
      h("div.error-banner", `Refused · ${r.code}`),
      h("p.muted", r.message),
    );
  }

  async function open(envelopeText: string): Promise<void> {
    if (!rehearsal) return;
    const keys = new StaticPqKeySource().set(
      rehearsal.payer.cosmos,
      rehearsal.payer.pqc.publicKey,
    );
    const result = await openNote(envelopeText, {
      network: { chainId: CHAIN_ID, evmChainId: EVM_CHAIN_ID },
      identity: {
        address: rehearsal.recipient.cosmos,
        sealKeys: rehearsal.sealKeys,
      },
      keys,
      store,
      now: () => Math.floor(Date.now() / 1000),
    });
    if (!result.ok) {
      showRefusal(result);
      return;
    }
    receiptLog ??= new ReceiptLog(
      sink,
      rehearsal.receiptKey,
      rehearsal.recipient.cosmos,
    );
    receiptLog.append("note-opened", result.noteHash, {
      amount: result.note.amount,
      from: result.note.from,
    });
    const check = verifyReceipts(sink.read(), rehearsal.receiptKey.publicKey);
    let claimBlock: HTMLElement;
    const escrowAddress = escrow.value.trim();
    if (isAddress(escrowAddress)) {
      const claimId = claimIdFor(escrowAddress, result.note);
      const calldata = encodeFunctionData({
        abi: CLAIM_ABI,
        functionName: "claim",
        args: [claimId, `0x${result.note.salt}` as `0x${string}`],
      });
      claimBlock = h(
        "details",
        h("summary", "Claim calldata (reveals the secret to the chain)"),
        h("pre.codeblock", calldata),
      );
    } else {
      claimBlock = h(
        "p.muted",
        "No valid escrow address is set, so no claim calldata is derived. Paste the deployed SealpayEscrow address above.",
      );
    }
    report.replaceChildren(
      h(
        "div.ok-banner",
        "Opened and verified: the envelope decrypted, the payer's ML-DSA-87 signature checked against the key we hold for the payer.",
      ),
      h(
        "div.kv",
        h("div", h("span.k", "Amount"), h("code", result.note.amount)),
        h("div", h("span.k", "Token"), h("code", result.note.token)),
        h("div", h("span.k", "From"), h("code", result.note.from)),
        h("div", h("span.k", "Memo"), h("code", result.note.memo)),
        h("div", h("span.k", "Claim secret"), h("code", result.note.salt)),
        h(
          "div",
          h("span.k", "Expires"),
          h("code", new Date(result.note.expiresAt * 1000).toISOString()),
        ),
        h(
          "div",
          h("span.k", "Receipt log"),
          h(
            "code",
            check.ok ? `${check.count} lines · ML-DSA-87 verified` : "broken",
          ),
        ),
      ),
      claimBlock,
    );
  }

  /** The deposit a payer made for this note, looked up the way the contract does. */
  function claimIdFor(
    escrowAddress: string,
    note: { token: string; amount: string; nonce: number; from: string },
  ): `0x${string}` {
    return keccak256(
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
          escrowAddress as Address,
          rehearsal!.payer.evm as Address,
          note.token as Address,
          rehearsal!.recipient.evm as Address,
          BigInt(note.amount),
          BigInt(note.nonce),
        ],
      ),
    );
  }

  /** A real tamper of the pasted envelope: one byte of the ciphertext is changed, so the seal or the signature must fail. */
  function tamperedEnvelope(text: string): string {
    if (!text.startsWith("qoreseal:")) return text + "!";
    const mid = Math.floor(text.length / 2);
    const flipped = text[mid] === "A" ? "B" : "A";
    return text.slice(0, mid) + flipped + text.slice(mid + 1);
  }

  async function attack(kind: "tamper" | "forge"): Promise<void> {
    if (!rehearsal) return;
    const recipient = {
      mlkemPublicKey: rehearsal.sealKeys.mlkemPublicKey,
      x25519PublicKey: rehearsal.sealKeys.x25519PublicKey,
    };
    if (kind === "tamper") {
      const raw = input.value.trim();
      if (!raw.startsWith("qoreseal:")) {
        showRefusal({
          ok: false,
          code: "ENVELOPE_MALFORMED",
          message:
            "Paste a valid envelope first; the tamper demo flips a byte of that very envelope.",
        });
        return;
      }
      await open(tamperedEnvelope(raw));
      return;
    }
    // Forge: a note that names the payer but is signed only by an attacker's keys.
    const now = Math.floor(Date.now() / 1000);
    const attacker = await deriveUnifiedAccount(rehearsal.mnemonic, 2);
    const note = buildNote({
      from: rehearsal.payer.cosmos,
      to: rehearsal.recipient.cosmos,
      token: FUSD,
      amount: "10000000",
      salt: newSalt(),
      nonce: now,
      notBefore: now - 60,
      expiresAt: now + 3600,
      memo: "forgery rehearsal",
      chainId: CHAIN_ID,
      evmChainId: EVM_CHAIN_ID,
    });
    const fields = { ...noteFields(note), from: note.from };
    const signedAsAttacker = signInstruction({
      fields,
      classicalKey: classicalKeyFromPrivate(
        hexToBytes(attacker.privateKey as `0x${string}`),
        "eth_secp256k1",
      ),
      pqKey: attacker.pqc,
    });
    await open(
      envelopeToText(sealInstruction(signedAsAttacker, recipient, "hybrid")),
    );
  }

  async function render(): Promise<void> {
    try {
      rehearsal = await load();
    } catch (err) {
      status.textContent = (err as Error).message;
      return;
    }
    if (!rehearsal) {
      status.textContent = "No keys in this browser yet.";
      report.replaceChildren(
        h(
          "div.card.pad",
          h("h2", "Make a guest identity first"),
          h(
            "p.muted",
            "The recipient that opens sealed notes is account 1 of the guest account the wallet keeps; make one (or import a recovery phrase) first.",
          ),
          h(
            "div.row-actions",
            h(
              "button.btn.btn-primary",
              {
                onclick: async () => {
                  rehearsal = await create();
                  await render();
                },
              },
              "Create guest account",
            ),
            h(
              "button.btn.btn-ghost",
              { onclick: () => wallet.openPanel() },
              "Open the wallet",
            ),
          ),
        ),
      );
      return;
    }
    status.textContent = `Recipient ${rehearsal.recipient.cosmos.slice(0, 20)}… · opening notes for ${CHAIN_ID}/${EVM_CHAIN_ID} · purpose ${NOTE_PURPOSE}`;
    const last = localStorage.getItem("sealpay.last-envelope");
    if (last && !input.value) input.value = last;
    const savedEscrow = localStorage.getItem("sealpay.escrow");
    if (savedEscrow && !escrow.value) escrow.value = savedEscrow;
    report.replaceChildren(
      h(
        "p.muted",
        "Paste a sealed note, then open it here. The decryption and the signature check happen in this browser; nothing is sent.",
      ),
    );
  }

  root.append(
    h("h1.page-title", "Open a sealed payment"),
    h(
      "p.lede",
      "The recipient opens the ML-KEM-1024 envelope with its own key, verifies the payer's ML-DSA-87 signature, and only then reveals the claim secret. A forged, replayed or misdirected note is refused with a code.",
    ),
    status,
    h(
      "div.card.pad",
      h("div.stack-tight", h("span.field-label", "Sealed note"), input),
      h(
        "div.stack-tight",
        h("span.field-label", "Escrow (for claim calldata)"),
        escrow,
      ),
      h(
        "div.row-actions",
        h(
          "button.btn.btn-primary",
          { onclick: () => void open(input.value.trim()) },
          "Open & verify",
        ),
        h(
          "button.btn.btn-ghost",
          { onclick: () => void attack("tamper") },
          "Try a tampered note",
        ),
        h(
          "button.btn.btn-ghost",
          { onclick: () => void attack("forge") },
          "Try a forged note",
        ),
        h(
          "button.btn.btn-ghost",
          {
            onclick: () => {
              store = new MemoryMandateStore();
              report.replaceChildren(
                h(
                  "p.muted",
                  "Replay memory cleared. Reopen the same note now and it will be accepted again.",
                ),
              );
            },
          },
          "Reset replay memory",
        ),
      ),
    ),
    report,
  );
  void render();
  return root;
}
