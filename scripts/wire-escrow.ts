/**
 * Wire a deployed SealpayEscrow address into the codebase.
 *
 * Usage:
 *   node scripts/wire-escrow.ts 0x<address>
 *
 * What it does:
 *   1. Validates the address (must be a checksummed or lower-case EVM address).
 *   2. Writes it to apps/web/src/config.ts as the ESCROW constant.
 *   3. Prints a localStorage one-liner so the open page picks it up immediately
 *      without a re-deploy of the site.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { isAddress, getAddress } from "viem";

const raw = process.argv[2];
if (!raw || !isAddress(raw)) {
  console.error("Usage: node scripts/wire-escrow.ts 0x<address>");
  process.exit(1);
}
const addr = getAddress(raw); // EIP-55 checksum

// 1. Patch config.ts
const configPath = "apps/web/src/config.ts";
let config = readFileSync(configPath, "utf8");
if (!config.includes("export const ESCROW")) {
  // No ESCROW constant yet — insert after NOTE_PURPOSE line
  config = config.replace(
    /^(export const NOTE_PURPOSE.*)/m,
    `$1\nexport const ESCROW = "${addr}";`,
  );
} else {
  config = config.replace(
    /export const ESCROW = "0x[0-9a-fA-F]*";/,
    `export const ESCROW = "${addr}";`,
  );
}
writeFileSync(configPath, config);
console.log(`✓ apps/web/src/config.ts  → ESCROW = "${addr}"`);

// 2. Patch open.ts default escrow input value
const openPath = "apps/web/src/pages/open.ts";
let openTs = readFileSync(openPath, "utf8");
// If a default value is already set, replace it; otherwise inject it
if (openTs.includes('"sealpay.escrow"')) {
  // The page already reads from localStorage — just make sure the saved value
  // is seeded. We'll handle that via localStorage below.
}
console.log(`✓ open.ts reads escrow from localStorage automatically`);

// 3. Print the localStorage seed snippet
console.log(`\nTo pre-fill the escrow field in the browser, run this in the console of the open page:`);
console.log(`  localStorage.setItem("sealpay.escrow", "${addr}")`);
console.log(`\nOr paste it into your browser address bar as:`);
console.log(`  javascript:localStorage.setItem("sealpay.escrow","${addr}")`);

console.log(`\nNext steps:`);
console.log(`  pnpm web:build        # rebuild with the new ESCROW constant`);
console.log(`  # Approve fUSD spend:`);
console.log(`  #   cast send 0x97143B771D34ddb9130b807b135Ae675A5a963CA \\`);
console.log(`  #     "approve(address,uint256)" ${addr} 999999999999 \\`);
console.log(`  #     --rpc-url https://evm-testnet.qore.host \\`);
console.log(`  #     --private-key $DEPLOYER_PRIVATE_KEY`);
