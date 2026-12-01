# Runbook (testnet, planned)

The offline paths are run and tested. The chain-registration steps below describe the intended live setup; they have **not** been exercised end to end by this build.

## 1. Keys outside the repository

```sh
pnpm sender init
pnpm recipient init
pnpm sender export-key payer.pq
pnpm recipient public > recipient.json
```

Files live in `~/.qore-sealpay/` (`QORE_SEALPAY_HOME` overrides). Both accounts are QoreChain unified accounts (secp256k1 + ML-DSA-87 from one mnemonic). The sender also needs a QoreSeal recipient card for the recipient's ML-KEM-1024 key; publish `recipient/public.json` and the signed card from `~/.qore-sealpay/recipient/card.json`.

## 2. Register keys on `qorechain-diana`

Each account registers its ML-DSA-87 key with a proof of possession (the one message the chain accepts classically signed). The recipient registers its ML-KEM-1024 key in the encryption-key registry and publishes a signed recipient card binding its X25519 key to both registered keys. Fund both accounts from the [testnet faucet](https://dashboard.qorechain.io/faucet) first.

The recipient's key can be read back with:

```sh
pnpm qore pq status <tx hash>          # if the qore CLI is installed
```

or through the `pqcKeyStatus` precompile used by `recipient/keysource.ts`. `verifyReceipts` and the CLI's `pnpm recipient receipts <key-hex>` check the signed log.

## 3. Seal and open

```sh
pnpm sender note recipient.json 10000000 --nonce 1 --memo "Invoice 42" --out note.sealpay
pnpm recipient open note.sealpay            # chain key lookup + claim calldata
pnpm recipient open note.sealpay --payer-key payer.pq --payer qor1<address>   # offline rehearsal
```

The CLI's default reader consults the chain for the payer's ML-DSA-87 key and fails closed. The `--payer-key` variant uses a fixed key file for local rehearsals and says so in its output.

## 4. Escrow (not deployed)

Deploy `SealpayEscrow`, approve fUSD for the escrow, and call `deposit` with the calldata printed by `pnpm sender calldata <escrow> recipient.json <amount> <nonce> <salt> <expiry>`. The recipient calls `claim` with the calldata printed by `pnpm recipient open … --escrow <escrow>`.

Foundry tests for the contract:

```sh
cd contracts && forge test
```
