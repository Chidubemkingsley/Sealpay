/** The payer's page: make a note, sign it, seal it to the recipient. */
import {
  parseUnits,
  encodeAbiParameters,
  encodeFunctionData,
  hexToBytes,
  isAddress,
  keccak256,
  parseAbiParameters,
  type Address,
} from "viem";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { h } from "../ui.ts";
import { CHAIN_ID, EVM_CHAIN_ID, FUSD, FUSD_DECIMALS } from "../config.ts";
import { buildNote } from "../../../../common/note.ts";
import { newSalt, sealNote, signNote } from "../../../../sender/note.ts";
import { create, load, type Rehearsal } from "../identity.ts";
import * as wallet from "../wallet/store.ts";

/** The payer's readiness on chain: key registered, EVM window live, fUSD held. */
function onChainStatus(): HTMLElement[] {
  const o = wallet.state.owner;
  if (!o) return [h("p.muted", "Reading the payer's on-chain status…")];
  return [
    h(
      "div.row-status",
      h(
        "span.status-pill",
        o.keyRegistered
          ? o.keyIsOurs
            ? "ML-DSA-87 key on chain"
            : "another key registered"
          : "key not registered",
      ),
      h(
        "span.status-pill",
        o.evmWindowOpen ? "EVM window live" : "no EVM window",
      ),
      h(
        "span.status-pill",
        `${(Number(o.fusdBank + o.fusdErc20) / 1_000_000).toFixed(2)} fUSD`,
      ),
      h(
        "button.btn.btn-small.btn-ghost",
        { onclick: () => wallet.openPanel() },
        "Open the wallet",
      ),
    ),
  ];
}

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

function field(label: string, input: HTMLElement): HTMLElement {
  return h("label.field", h("span.field-label", label), input);
}

export function createPage(): HTMLElement {
  const root = h("section.page-wrap");
  const status = h("div.status-line", "Loading your browser keys…");
  const result = h("div.result-stack");

  async function render(envelopeText?: string): Promise<void> {
    let id: Rehearsal | undefined;
    try {
      id = await load();
    } catch (err) {
      status.textContent = (err as Error).message;
      return;
    }
    result.replaceChildren();
    if (!id) {
      status.textContent = "No keys in this browser yet.";
      result.append(
        h(
          "div.card.pad",
          h("h2", "Start a rehearsal"),
          h(
            "p",
            "Make a throwaway payer and recipient in this browser, from one recovery phrase the wallet keeps on this device. Nothing is registered until you choose to, no funds move by themselves.",
          ),
          h(
            "div.row-actions",
            h(
              "button.btn.btn-primary",
              {
                onclick: async () => {
                  id = await create();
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
    status.textContent = "Guest identity ready in this browser.";
    const chainBox = h("div.result-stack");
    const stop = wallet.subscribe(() => {
      if (!root.isConnected) {
        stop();
        return;
      }
      chainBox.replaceChildren(...onChainStatus());
    });
    chainBox.append(...onChainStatus());
    const amount = h("input", {
      type: "text",
      value: "12.5",
      placeholder: "12.5",
      spellcheck: "false",
    }) as HTMLInputElement;
    const memo = h("input", {
      type: "text",
      value: "Invoice 42 — design work",
      maxlength: "280",
    }) as HTMLInputElement;
    const hours = h("input", {
      type: "number",
      value: "24",
      min: "1",
      max: "720",
    }) as HTMLInputElement;
    const escrow = h("input", {
      type: "text",
      placeholder: "0x… (required for escrow calldata)",
      spellcheck: "false",
    }) as HTMLInputElement;
    const out = h("div.seal-output");

    async function seal(): Promise<void> {
      out.replaceChildren(
        h("p.muted", "Signing with ML-DSA-87 and sealing with ML-KEM-1024…"),
      );
      try {
        const units = parseUnits(amount.value.trim() || "0", FUSD_DECIMALS);
        if (units <= 0n) throw new Error("The amount must be positive.");
        const now = Math.floor(Date.now() / 1000);
        const note = buildNote({
          from: id!.payer.cosmos,
          to: id!.recipient.cosmos,
          token: FUSD,
          amount: units.toString(),
          salt: newSalt(),
          nonce: now,
          notBefore: now,
          expiresAt: now + Number(hours.value || 24) * 3600,
          memo: memo.value,
        });
        const signed = signNote(note, {
          address: id!.payer.cosmos,
          classicalKey: classicalKeyFromPrivate(
            hexToBytes(id!.payer.privateKey as `0x${string}`),
            "eth_secp256k1",
          ),
          pqKey: {
            algorithmId: 1,
            publicKey: id!.payer.pqc.publicKey,
            secretKey: id!.payer.pqc.secretKey,
          },
        });
        const sealed = sealNote({
          signed,
          note,
          recipient: {
            mlkemPublicKey: id!.sealKeys.mlkemPublicKey,
            x25519PublicKey: id!.sealKeys.x25519PublicKey,
          },
        });
        localStorage.setItem("sealpay.last-envelope", sealed.envelope);
        const envelopeBox = h("textarea.envelope", {
          readonly: true,
          rows: "7",
        }) as HTMLTextAreaElement;
        envelopeBox.value = sealed.envelope;
        const details: HTMLElement[] = [];
        const extra: HTMLElement[] = [];
        const escrowAddress = escrow.value.trim();
        if (isAddress(escrowAddress)) {
          localStorage.setItem("sealpay.escrow", escrowAddress);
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
                escrowAddress as Address,
                id!.payer.evm as Address,
                FUSD as Address,
                id!.recipient.evm as Address,
                units,
                BigInt(note.nonce),
              ],
            ),
          );
          const hash = keccak256(
            encodeAbiParameters(parseAbiParameters(["bytes32", "bytes32"]), [
              claimId,
              `0x${note.salt}` as `0x${string}`,
            ]),
          );
          const data = encodeFunctionData({
            abi: DEPOSIT_ABI,
            functionName: "deposit",
            args: [
              FUSD as Address,
              id!.recipient.evm as Address,
              units,
              BigInt(note.nonce),
              hash,
              BigInt(note.expiresAt),
            ],
          });
          details.push(
            h("div", h("span.k", "Claim id"), h("code", claimId)),
            h("div", h("span.k", "Secret hash on chain"), h("code", hash)),
          );
          extra.push(
            h(
              "details",
              h("summary", "Escrow deposit calldata"),
              h("pre.codeblock", data),
            ),
          );
        } else if (escrowAddress) {
          extra.push(
            h(
              "div.error-banner",
              "That is not a valid escrow address. No deposit calldata was produced.",
            ),
          );
        }
        out.replaceChildren(
          h(
            "div.ok-banner",
            "Sealed. Only the recipient's ML-KEM-1024 key opens this envelope.",
          ),
          h(
            "div.kv",
            h("div", h("span.k", "Note hash"), h("code", sealed.noteHash)),
            h(
              "div",
              h("span.k", "Amount"),
              h(
                "code",
                `${amount.value.trim()} fUSD (${units.toString()} base units)`,
              ),
            ),
            h("div", h("span.k", "Claim secret (salt)"), h("code", note.salt)),
            ...details,
          ),
          ...extra,
          h(
            "div.stack-tight",
            h("span.field-label", "QoreSeal envelope"),
            envelopeBox,
          ),
          h(
            "div.row-actions",
            h(
              "button.btn.btn-ghost",
              {
                onclick: () => {
                  void navigator.clipboard.writeText(envelopeBox.value);
                },
              },
              "Copy envelope",
            ),
            h(
              "button.btn.btn-primary",
              {
                onclick: () => {
                  location.hash = "#/open";
                },
              },
              "Open as the recipient →",
            ),
          ),
        );
      } catch (err) {
        out.replaceChildren(h("div.error-banner", (err as Error).message));
      }
    }

    result.append(
      chainBox,
      h(
        "div.card.pad",
        h("h2", "Seal a payment"),
        h(
          "p.muted",
          `Payer ${id.payer.cosmos.slice(0, 20)}… → recipient ${id.recipient.cosmos.slice(0, 20)}… on ${CHAIN_ID}/${EVM_CHAIN_ID}.`,
        ),
        h(
          "div.form-grid",
          field("Amount (fUSD)", amount),
          field("Hours until expiry", hours),
        ),
        field("Memo (untrusted text)", memo),
        h(
          "button.btn.btn-primary",
          { onclick: () => void seal() },
          "Sign & seal",
        ),
      ),
      out,
    );
    if (envelopeText) {
      localStorage.setItem("sealpay.last-envelope", envelopeText);
      location.hash = "#/open";
    }
  }

  root.append(
    h("h1.page-title", "Create a sealed payment"),
    h(
      "p.lede",
      "The payer writes the amount and a random claim secret, signs with ML-DSA-87, and encrypts the whole note to the recipient's registered ML-KEM-1024 key. The chain sees only the deposit and the hash of the secret.",
    ),
    status,
    result,
  );
  void render();
  return root;
}
