/**
 * chain.ts - reading QoreChain from the browser: the EVM RPC directly, the REST
 * API through the same-origin proxy. Read-only; nothing here signs.
 */
import { createPublicClient, erc20Abi, http, type Address, type Hex, type PublicClient } from "viem";
import { EVM_CHAIN_ID, EVM_RPC, REST } from "./config.ts";

export const chain = {
  id: EVM_CHAIN_ID,
  name: "QoreChain testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
};

export const evm = createPublicClient({ chain, transport: http(EVM_RPC, { retryCount: 1, timeout: 20_000 }) }) as PublicClient;

export async function rest<T>(path: string): Promise<T | undefined> {
  const r = await fetch(`${REST}${path}`);
  if (r.status === 404) return undefined;
  if (!r.ok) throw new Error(`QoreChain REST ${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** An ERC-20 balance, read straight from the EVM RPC. */
export async function erc20Balance(token: string, holder: string): Promise<bigint> {
  return evm.readContract({
    address: token as Address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [holder as Hex],
  }) as Promise<bigint>;
}
