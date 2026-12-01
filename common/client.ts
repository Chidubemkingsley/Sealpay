/** A public EVM client for reading the PQC key registry on the testnet. */
import { createPublicClient, defineChain, http } from "viem";
import { TESTNET_EVM_CHAIN_ID, TESTNET_CHAIN_ID, type Network } from "./network.ts";

export const qoreTestnet = defineChain({
  id: TESTNET_EVM_CHAIN_ID,
  name: TESTNET_CHAIN_ID,
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
});

export function publicClient(net: Pick<Network, "evmRpc">) {
  return createPublicClient({ chain: qoreTestnet, transport: http(net.evmRpc) });
}
