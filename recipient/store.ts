/**
 * Sealpay. Adapted from Peal Bidder (Apache-2.0, github.com/Adityaakr/peal-bidder);
 * rewritten for sealed payments. See NOTICE for file-by-file provenance.
 */
/**
 * The on-disk replay memory: the highest accepted nonce per payer, in a 0600
 * file. A corrupt file stops the recipient rather than resetting the nonces.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { MandateRecord, MandateStore } from "./memory-store.ts";

export type { MandateRecord, MandateStore } from "./memory-store.ts";
export { MemoryMandateStore } from "./memory-store.ts";

export class FileMandateStore implements MandateStore {
  constructor(
    private readonly path: string,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  private load(): Record<string, MandateRecord> {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
    return JSON.parse(text) as Record<string, MandateRecord>;
  }

  async acceptNonce(owner: string, nonce: number, documentHash: string): Promise<boolean> {
    const records = this.load();
    const last = records[owner];
    if (last && nonce <= last.nonce) return false;
    records[owner] = { nonce, documentHash, acceptedAt: this.now() };
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.path);
    return true;
  }

  async current(owner: string): Promise<MandateRecord | undefined> {
    return this.load()[owner];
  }
}
