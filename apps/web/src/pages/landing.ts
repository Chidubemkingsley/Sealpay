/** Landing page: what Sealpay is, how the seal works, and the four rubric requirements. */
import { h, icon, mark } from "../ui.ts";
import { REPO } from "../config.ts";

const STEPS: [string, string, string][] = [
  [
    "01",
    "Write",
    "The payer chooses an amount and a random claim secret, then writes a SealedNote: amount, token, recipient, expiry and a memo.",
  ],
  [
    "02",
    "Sign",
    "QoreSign signs the note with secp256k1 + ML-DSA-87. The signature binds the chain, the payer, the recipient and the purpose.",
  ],
  [
    "03",
    "Seal",
    "QoreSeal encrypts the signed note with ML-KEM-1024 + X25519 to the recipient's registered key. The envelope is safe to publish.",
  ],
  [
    "04",
    "Escrow",
    "The deposit holds the funds under the hash of the claim secret. The amount is visible on chain; the secret is not.",
  ],
  [
    "05",
    "Open",
    "Only the recipient's decryption key opens the envelope. The recipient checks the payer's ML-DSA-87 key on chain, then reveals the secret to claim.",
  ],
];

const REQUIREMENTS: [string, string, string][] = [
  [
    "ML-KEM-1024 encryption",
    "QoreSeal hybrid envelopes",
    "sender/note.ts · recipient/inbox.ts",
  ],
  [
    "Registered recipient keys",
    "pqcKeyStatus + KEM registry",
    "recipient/keysource.ts",
  ],
  ["ML-DSA key binding", "hybrid QoreSign instruction", "recipient/inbox.ts"],
  [
    "Client-side encryption & decryption",
    "both run in this browser",
    "apps/web/src/pages/",
  ],
];

export function landing(): HTMLElement {
  return h(
    "section",
    h(
      "div.hero",
      h(
        "div.wrap.hero-grid",
        h(
          "div",
          h("div.eyebrow", "QoreChain · Encrypted Apps · Build Before Q-Day"),
          h(
            "h1.hero-title",
            "A payment stays sealed",
            h("br"),
            "until the right person",
            h("em", " opens it."),
          ),
          h(
            "p.hero-sub",
            "Sealpay encrypts payment instructions to the recipient's post-quantum key. The amount is escrowed in the clear; the claim secret travels in an ML-KEM-1024 envelope signed with ML-DSA-87. A thief with the envelope learns nothing.",
          ),
          h(
            "div.hero-actions",
            h("a.btn.btn-primary", { href: "#/create" }, "Seal a payment"),
            h("a.btn.btn-ghost", { href: "#/open" }, "Open a payment"),
            h(
              "a.btn.btn-ghost",
              { href: REPO, target: "_blank", rel: "noopener" },
              icon("github"),
              " Source",
            ),
          ),
        ),
        h(
          "div.hero-panel",
          h("div.panel-label", "A SEALED NOTE"),
          h(
            "pre.note-sample",
            "{\n",
            '  "type": "SealedNote",\n',
            '  "amount": "12500000",\n',
            '  "salt": "9f3c…e1a0",\n',
            '  "to": "qor1recipient…",\n',
            '  "memo": "Invoice 42"\n',
            "}\n",
          ),
          h("div.panel-rule"),
          h(
            "div.panel-foot",
            h("span.tag.tag-pq", "ML-KEM-1024"),
            h("span.tag.tag-pq", "ML-DSA-87"),
            h("span.tag", "client-side"),
          ),
        ),
      ),
    ),
    h(
      "div.wrap",
      h(
        "section.section",
        h("h2.sec-title", "The seal, step by step"),
        h(
          "div.step-rail",
          ...STEPS.map(([n, title, body]) =>
            h("div.step", h("div.step-n", n), h("h3", title), h("p", body)),
          ),
        ),
      ),
      h(
        "section.section#requirements",
        h("h2.sec-title", "What the category asks for"),
        h(
          "div.req-table",
          ...REQUIREMENTS.map(([req, how, where]) =>
            h(
              "div.req-row",
              h("div.req-name", req),
              h("div.req-how", how),
              h("code", where),
            ),
          ),
        ),
      ),
      h(
        "section.section.cta-band",
        h(
          "div",
          h("h2.sec-title", "Try the rehearsal"),
          h(
            "p",
            "Make a payer and a recipient in your browser. Seal a note, open it, and watch forged, tampered and replayed notes get refused. No install, no wallet, no funds.",
          ),
        ),
        h("a.btn.btn-primary", { href: "#/create" }, "Open the app →"),
      ),
      h(
        "section.section",
        h("h2.sec-title", "Honest limits"),
        h(
          "ul.limits",
          h(
            "li",
            "The rehearsal keys are made in your browser; no key is registered on chain and no funds move.",
          ),
          h(
            "li",
            "SealpayEscrow is built and Foundry-tested, but not deployed to the testnet. The deposit and claim calldata are derived only when you paste a deployed escrow address; with none set, no calldata is shown.",
          ),
          h(
            "li",
            "The memo is untrusted text from the payer. It is displayed as data, never interpreted as an instruction.",
          ),
          h(
            "li",
            "The payer knows the claim secret and can refund after expiry; until then the contract pays only the named recipient.",
          ),
        ),
      ),
    ),
    h(
      "footer.site-footer",
      h(
        "div.wrap",
        h(
          "div.foot-line",
          h("span", mark("sealpay", 22), " Sealpay"),
          h(
            "span",
            "Apache-2.0 · QoreChain testnet · designed for the Encrypted Apps bounty",
          ),
          h("a", { href: REPO, target: "_blank", rel: "noopener" }, "Source"),
        ),
      ),
    ),
  );
}
