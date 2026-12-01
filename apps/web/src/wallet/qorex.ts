/**
 * qorex.ts - QoreChain's own wallet.
 *
 * The full integration runs on QoreChain's QoreX integrations kit
 * (`@qorechain/qorex-types`): its typed native provider, its EIP-6963 discovery
 * and its `signAndBroadcast` path, with which a page can ask QoreX to send QOR
 * to the guest account (the user approves the transfer in QoreX). That package
 * is not part of Sealpay's dependencies yet, so this module reports itself as
 * unavailable and the panel explains what to install. Nothing here fakes a
 * provider: `available()` is false and every entry point throws.
 *
 * When `@qorechain/qorex-types` is added, port Peal Bidder's
 * `apps/web/src/wallet/qorex.ts` (the memo there is "Peal Bidder: fund my guest
 * account"; Sealpay's is "Sealpay: fund my account") and this note can go.
 */

export const REQUIRED_PACKAGE = "@qorechain/qorex-types";

export const MISSING_MESSAGE =
  "QoreX support requires @qorechain/qorex-types — install it to enable";

export interface QorexAccount {
  cosmos: string;
  evm?: string;
}

export function available(): boolean {
  return false;
}

export async function connect(): Promise<QorexAccount> {
  throw new Error(MISSING_MESSAGE);
}

export async function sendQor(
  _from: string,
  _to: string,
  _uqor: bigint,
): Promise<{ txHash: string; warning: string | null }> {
  void _from;
  void _to;
  void _uqor;
  throw new Error(MISSING_MESSAGE);
}
