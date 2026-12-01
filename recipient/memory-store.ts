/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * Replay memory, in memory. Browser-safe: no Node imports, so the web app can
 * use exactly the same replay rule as the CLI.
 */
export interface MandateRecord {
  nonce: number;
  documentHash: string;
  acceptedAt: number;
}

export interface MandateStore {
  /** Record `nonce` for `owner` if it is above the last one; false otherwise. */
  acceptNonce(owner: string, nonce: number, documentHash: string): Promise<boolean>;
  current(owner: string): Promise<MandateRecord | undefined>;
}

export class MemoryMandateStore implements MandateStore {
  private readonly records = new Map<string, MandateRecord>();
  constructor(private readonly now: () => number = () => Math.floor(Date.now() / 1000)) {}

  async acceptNonce(owner: string, nonce: number, documentHash: string): Promise<boolean> {
    const last = this.records.get(owner);
    if (last && nonce <= last.nonce) return false;
    this.records.set(owner, { nonce, documentHash, acceptedAt: this.now() });
    return true;
  }

  async current(owner: string): Promise<MandateRecord | undefined> {
    return this.records.get(owner);
  }
}
