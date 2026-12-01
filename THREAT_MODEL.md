# Threat model

## Assets

- The escrowed ERC-20 amount, held by `SealpayEscrow`.
- The claim secret (`salt`) inside the sealed note. Revealing it to the contract pays the named recipient.
- The payer's classical and ML-DSA-87 signing keys; the recipient's ML-KEM-1024 decryption key.

## What an attacker would want, and what stops it

**Read a note in transit (harvest now, decrypt later).** The note travels in a QoreSeal envelope: ML-KEM-1024 + X25519 hybrid encryption to a key the recipient registered on chain. A recorded envelope stays unreadable to a classical attacker, and the ML-KEM layer is intended to survive a quantum attacker. The amount is *not* hidden: it is a public deposit parameter. The memo and claim secret are hidden.

**Forge a payment instruction.** The recipient verifies a qore-pq-kit messaging instruction and requires its ML-DSA-87 layer (`ml-dsa-87-hybrid`). The signature is checked against the payer's key read from the `pqcKeyStatus` precompile, with proof of possession required. A classical-only signature, a key from another account or an unproven key is refused before any receipt is signed. Code: `recipient/inbox.ts`; cases: `test/sealpay.test.ts`.

**Tamper with the note.** The signature covers the canonical body; the recipient re-canonicalises and refuses non-canonical text. The instruction's fields (payer, recipient, nonce, chain, expiry) must agree with the note inside. A changed amount fails the signature or the schema.

**Replay or roll back a note.** The highest accepted nonce per payer is stored strictly increasing (in memory on the site, in a 0600 file in the CLI). A note with the same or an older nonce is refused as `REPLAYED`. The escrow additionally refuses a duplicate claim id at deposit.

**Redirect a note to another recipient.** The QoreSeal envelope is bound to the recipient's address and purpose: it does not open for anyone else. The note itself names the recipient and the chain, and the recipient refuses a mismatch. The escrow sends funds only to the address recorded at deposit, not to `msg.sender`.

**Steal the recipient's decryption key.** The attacker reads notes sealed to that recipient. It still cannot change a payer's signature or the escrow's recipient; the damage is confidentiality of notes, not redirection of deposits. Key material is kept in a 0600 file outside the repository, or in browser storage for the rehearsal.

**Strip the post-quantum layer.** A signature with `signatureType` other than `ml-dsa-87-hybrid` is refused as `SIGNATURE_NOT_PQ` before verification.

**Feed untrusted text to the recipient.** The memo is displayed as text, never executed or interpreted as an instruction. Browser rendering goes through `textContent`, not `innerHTML`.

**Break the receipt log.** Each line is signed with ML-DSA-87 and chained to the previous line's hash; deletion, reordering and editing are detected, and the whole log is checked with a batch verification.

**Steal the escrow by guessing the salt.** The salt is 32 bytes from the browser's or OS's random source. The escrow requires `keccak256(claimId || salt)` to equal the deposit's stored hash.

## What is not protected

- **The amount is public.** The contract takes the amount in the clear. This entry does not hide balances or amounts; it hides the instruction and the claim secret. Hidden amounts would require commitments and a range-proof system, which is out of scope.
- **The payer knows the salt.** The payer cannot use it to redirect funds: the contract pays only the address named at deposit. The payer *can* refund after expiry, which is intended. The payer can also withhold the note entirely; the escrow protects a recipient whose note arrived, not one who was never told about the payment.
- **The escrow contract is unaudited and not deployed.** Its tests cover the intended rules, but no external review or live run has happened.
- **QoreSeal 0.1.0 is a draft** awaiting external review. The X25519 component is classical; the ML-KEM-1024 component is the post-quantum one.
- **Chain endpoints use classical ECDSA TLS certificates.** An impostor endpoint could lie about key-registry reads. The CLI's rehearsal mode with an explicit payer key file avoids that read; the site's browser rehearsal makes no chain read at all.
- **A compromised browser** can read the rehearsal keys in localStorage. The rehearsal holds no funds and is labelled as such.
- **Front-running** a claim is harmless: the claim pays only the named recipient. A front-run refund after expiry is also harmless to the recipient, who failed to claim in time.
