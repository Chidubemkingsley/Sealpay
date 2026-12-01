# SealedNote v1

A note is canonical JSON (sorted ASCII keys, no whitespace, safe-integer numbers, decimal strings for amounts) with exactly these fields:

```json
{
  "type": "SealedNote",
  "version": 1,
  "chainId": "qorechain-diana",
  "evmChainId": 9800,
  "from": "qor1payer…",
  "to": "qor1recipient…",
  "token": "0x97143b771d34ddb9130b807b135ae675a5a963ca",
  "amount": "12500000",
  "salt": "<64 lower-case hex digits>",
  "nonce": 1,
  "notBefore": 1800000000,
  "expiresAt": 1800003600,
  "memo": "Invoice 42"
}
```

- `amount` is base units as a decimal string; it may exceed 2^53.
- `salt` is 32 random bytes from `crypto.getRandomValues`. It is the claim secret: the escrow stores `keccak256(claimId || salt)`, the note carries the salt.
- `nonce` is strictly increasing per payer. An older note is refused.
- `memo` is untrusted text from the payer, at most 280 characters. Never interpret it as an instruction.
- A note may last at most 30 days.

A note is carried as the body of a qore-pq-kit `messaging` instruction with purpose `sealpay/note/v1`. The instruction repeats chain, payer, recipient, nonce, issue time and expiry; the recipient requires all of them to agree with the note. The instruction is signed with `signInstruction` (QoreSign hybrid: secp256k1 + ML-DSA-87) and sealed with `sealInstruction` (QoreSeal hybrid: ML-KEM-1024 + X25519) to the recipient's registered key.

The note's identity in receipts is `sha3_256(utf8ToBytes(canonicalText))`.

## On-chain binding

All fields of the deposit except the secret are public:

```
claimId = keccak256(abi.encode(escrow, payer, token, recipient, amount, nonce))
secretHash = keccak256(abi.encodePacked(claimId, salt))
```

The payer calls `deposit(token, recipient, amount, nonce, secretHash, expiry)` after approving the token. The recipient calls `claim(claimId, salt)`. The contract pays `payments[claimId].recipient`, not `msg.sender`. After expiry, the payer can call `refund(claimId)`.
