# Runbook (testnet)

The offline paths are run and tested. The chain-registration and escrow steps
describe the full live setup; they require a funded account on `qorechain-diana`.

## 0. Fund an account

Go to **https://dashboard.qorechain.io/faucet** and request fUSD + QOR for the
EVM address printed by `pnpm sender address`. You need QOR for gas and fUSD to
deposit into the escrow.

## 1. Keys outside the repository

```sh
pnpm sender init
pnpm recipient init
pnpm sender export-key payer.pq
```

Files live in `~/.qore-sealpay/` (`QORE_SEALPAY_HOME` overrides). Both accounts
are QoreChain unified accounts (secp256k1 + ML-DSA-87 from one mnemonic). The
sender also needs the recipient's public card; share `~/.qore-sealpay/recipient/public.json`
and `card.json` between the two sides.

## 2. Register keys on `qorechain-diana`

Fund both accounts from the faucet, then register the ML-DSA-87 and ML-KEM-1024
keys on chain. The recipient's key can be read back through the `pqcKeyStatus`
precompile used by `recipient/keysource.ts`.

## 3. Deploy SealpayEscrow

```sh
# From the repo root — exports the EVM private key of the funded sender account
export DEPLOYER_PRIVATE_KEY=0x<your_funded_private_key>

cd contracts
forge script script/Deploy.s.sol \
  --rpc-url diana \
  --private-key $DEPLOYER_PRIVATE_KEY \
  --broadcast \
  --verify \
  --verifier blockscout \
  --verifier-url https://explorer-testnet.qore.host/api \
  -vvvv
```

Foundry prints `Deployed to: 0x<address>`. Copy it and run the wiring script
from the repo root:

```sh
cd ..
node scripts/wire-escrow.ts 0x<address>
pnpm web:build
```

`wire-escrow.ts` writes the address into `apps/web/src/config.ts` and prints a
`localStorage` one-liner to pre-fill the escrow field in the open page immediately
(without waiting for a redeployment of the site).

## 4. Approve fUSD for the escrow

```sh
cast send 0x97143B771D34ddb9130b807b135Ae675A5a963CA \
  "approve(address,uint256)" 0x<escrow_address> 999999999999 \
  --rpc-url https://evm-testnet.qore.host \
  --private-key $DEPLOYER_PRIVATE_KEY
```

## 5. Seal, deposit and claim

```sh
# Payer seals a note
pnpm sender note recipient.json 10000000 --memo "Invoice 42" --out note.sealpay

# Or let Groq draft the fields (falls back to rules if no key)
export GROQ_API_KEY=gsk_…          # or write to ~/.qore-sealpay/groq.env (0600)
pnpm sender draft recipient.json --max 100 \
  --request "Pay 12.5 fUSD for invoice 42, net 48 hours"

# Payer deposits into the escrow
pnpm sender calldata 0x<escrow> recipient.json <amount> <nonce> <salt> <expiry>
# → submit the printed calldata with cast or a wallet

# Recipient opens, verifies and gets claim calldata
pnpm recipient open note.sealpay --payer-key payer.pq --payer qor1… \
  --escrow 0x<escrow>
# → submit the claim calldata with cast or a wallet
```

## 6. Foundry tests

```sh
cd contracts && forge test -vvv
```

Ten tests pass offline, including a fuzz property that the escrow pays only with
the correct salt.
