// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {SealpayEscrow} from "../src/SealpayEscrow.sol";

/**
 * Deploy SealpayEscrow to QoreChain testnet (qorechain-diana, chainId 9800).
 *
 * Usage:
 *   cd contracts
 *   source ../.env          # loads DEPLOYER_PRIVATE_KEY
 *   forge script script/Deploy.s.sol \
 *     --rpc-url diana \
 *     --private-key $DEPLOYER_PRIVATE_KEY \
 *     --broadcast \
 *     --verify \
 *     --verifier blockscout \
 *     --verifier-url https://explorer-testnet.qore.host/api \
 *     -vvvv
 *
 * After the run, copy the "Deployed to:" address and run:
 *   cd ..
 *   node scripts/wire-escrow.ts <0x_address>
 * That command updates config.ts and prints the localStorage snippet for the
 * browser.
 *
 * DEPLOYER_PRIVATE_KEY is the EVM private key (0x…) of a funded account.
 * Get testnet tokens: https://dashboard.qorechain.io/faucet
 */
contract DeploySealpay is Script {
    function run() external {
        vm.startBroadcast();
        SealpayEscrow escrow = new SealpayEscrow();
        console.log("Deployed to:", address(escrow));
        vm.stopBroadcast();
    }
}
