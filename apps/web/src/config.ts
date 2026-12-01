/** Public constants for the browser rehearsal. Nothing here is a secret. */
export const CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;
export const FUSD = "0x97143b771d34ddb9130b807b135ae675a5a963ca";
export const FUSD_DECIMALS = 6;
export const NOTE_PURPOSE = "sealpay/note/v1";
export const ESCROW = "0xE3d5AC8E0d069ffFCB525E2BA0Bb3feEC8A262E9";
export const REPO = "https://github.com/Chidubemkingsley/Sealpay";
export const FAUCET = "https://dashboard.qorechain.io/faucet";

/**
 * Where the app talks to the chain. The EVM RPC allows browser calls from any
 * origin; the REST API and the CometBFT RPC send no CORS headers, so the app
 * reaches them through same-origin paths the host forwards (Vite's dev server
 * locally, vercel.json's rewrites when hosted). Neither proxy holds keys.
 */
export const REST = `${location.origin}/api/qore/rest`;
export const COMET_RPC = `${location.origin}/api/qore/rpc`;
export const EVM_RPC = "https://evm-testnet.qore.host";

/** fUSD, the testnet token: 6 decimals; the faucet pays it as this bank coin. */
export const FUSD_DENOM = "erc20:0x97143B771D34ddb9130b807b135Ae675A5a963CA";

/** Fees on the testnet: a fixed native fee, EVM at up to 200 gwei. */
export const NATIVE_FEE = {
  amount: [{ denom: "uqor", amount: "150000" }],
  gas: "1000000",
};
export const MAX_FEE_PER_GAS = 200_000_000_000n;
export const QOREX_HELP = "https://docs.qorechain.io/qorex/browser-extension";
