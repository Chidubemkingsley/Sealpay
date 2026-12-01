/**
 * Register the deployer's ML-DSA-87 key on qorechain-diana.
 * Required once before any EVM transaction.
 *
 *   source .env && pnpm tsx scripts/register-pq.ts
 */
import {
  buildRegisterPqcKeyMsg,
  deriveUnifiedAccount,
  fetchPqcStatus,
  isRegisteredPqcKey,
  signProofOfPossession,
  verifyProofOfPossession,
} from "@qorechain/sdk";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner } from "@qorechain/sdk";

const MNEMONIC = process.env.DEPLOYER_MNEMONIC?.replace(/^"|"$/g, "").trim();
const REST =
  process.env.QORE_REST_URL?.trim() || "https://api-testnet.qore.host";
const RPC = process.env.QORE_RPC_URL?.trim() || "https://rpc-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";

if (!MNEMONIC) {
  console.error("DEPLOYER_MNEMONIC not set");
  process.exit(1);
}

async function main() {
  const acc = await deriveUnifiedAccount(MNEMONIC!, 0);
  console.log("Account :", acc.cosmos);
  console.log("EVM     :", acc.evm);

  const status = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  if (status.registered) {
    if (isRegisteredPqcKey(status, acc.pqc.publicKey)) {
      console.log("Already registered — nothing to do.");
      return;
    }
    throw new Error(
      "A DIFFERENT ML-DSA-87 key is already registered for this address.",
    );
  }

  const proofOfPossession = signProofOfPossession({
    chainId: CHAIN_ID,
    account: acc.cosmos,
    keypair: acc.pqc,
  });
  if (
    !verifyProofOfPossession({
      chainId: CHAIN_ID,
      account: acc.cosmos,
      publicKey: acc.pqc.publicKey,
      proof: proofOfPossession,
    })
  ) {
    throw new Error("Proof of possession failed local verification.");
  }

  const msg = buildRegisterPqcKeyMsg(acc.cosmos, {
    pqcKeypair: acc.pqc,
    proofOfPossession,
  });

  // Fetch sequence
  const seqRes = await fetch(
    `${REST}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`,
  );
  const seqJson = (await seqRes.json()) as {
    account: { account_number: string; sequence: string };
  };
  const accountNumber = Number(seqJson.account.account_number);
  const sequence = Number(seqJson.account.sequence);
  console.log(`Account number: ${accountNumber}, sequence: ${sequence}`);

  const fee = { amount: [{ denom: "uqor", amount: "50000" }], gas: "400000" };
  const signer = new EthNativeSigner(acc, {
    signMode: "classical",
    rest: REST,
  });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber,
      sequence,
      fee,
      messages: [msg],
    });
    if (res.code !== 0)
      throw new Error(`Tx failed code ${res.code}: ${res.rawLog}`);
    console.log(`\nML-DSA-87 key registered! Tx: ${res.transactionHash}`);
  } finally {
    transport.disconnect();
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
