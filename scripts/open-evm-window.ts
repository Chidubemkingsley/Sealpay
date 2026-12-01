/**
 * Open an unscoped EVM authorisation window on qorechain-diana.
 * Required before any EVM transaction (including contract deployment).
 * A scoped window refuses contract creation, so this opens an unscoped one.
 *
 *   DEPLOYER_MNEMONIC="..." pnpm tsx scripts/open-evm-window.ts
 */
import { deriveUnifiedAccount, openEvmWindowMsg } from "@qorechain/sdk";
import { evmWindowCost } from "@qorechain/evm";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner } from "@qorechain/sdk";

const MNEMONIC = process.env.DEPLOYER_MNEMONIC?.replace(/^"|"$/g, "").trim();
const REST = "https://api-testnet.qore.host";
const RPC  = "https://rpc-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";

if (!MNEMONIC) { console.error("DEPLOYER_MNEMONIC not set"); process.exit(1); }

async function main() {
  const acc = await deriveUnifiedAccount(MNEMONIC!, 0);
  console.log("Account:", acc.cosmos);

  // Generous window: 300 blocks (~5 min), 5 txs, 2M gas each at 250 gwei, no value
  const gasPerTx = 2_000_000n;
  const maxFeePerGas = 250_000_000_000n;
  const maxTxs = 5;
  const blocks = 300;
  const perTx = evmWindowCost({ gas: gasPerTx, maxFeePerGas, value: 0n });
  const maxValue = perTx * BigInt(maxTxs);

  const msg = openEvmWindowMsg({
    sender: acc.cosmos,
    blocks,
    maxTxs,
    maxValue,
    // no allowedTargets = unscoped (required for contract creation)
  });

  // Fetch sequence
  const seqRes = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  const seqJson = await seqRes.json() as { account: { account_number: string; sequence: string } };
  const accountNumber = Number(seqJson.account.account_number);
  const sequence      = Number(seqJson.account.sequence);
  console.log(`Sequence: ${sequence}, maxValue: ${maxValue} uqor`);

  const fee = { amount: [{ denom: "uqor", amount: "50000" }], gas: "400000" };
  const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID, accountNumber, sequence, fee, messages: [msg],
    });
    if (res.code !== 0) throw new Error(`Tx failed code ${res.code}: ${res.rawLog}`);
    console.log(`\nEVM window opened! Tx: ${res.transactionHash}`);
    console.log(`Window: ${blocks} blocks, ${maxTxs} txs, unscoped`);
    console.log(`\nNow deploy with:`);
    console.log(`  cd contracts && forge script script/Deploy.s.sol --rpc-url https://evm-testnet.qore.host --private-key $DEPLOYER_PRIVATE_KEY --broadcast -vvvv`);
  } finally {
    transport.disconnect();
  }
}

main().catch(e => { console.error((e as Error).message); process.exit(1); });
