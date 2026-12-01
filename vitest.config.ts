// Modified scaffolding from Peal Bidder (Apache-2.0); see NOTICE.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    env: { SEALPAY_PLANNER: "rules" },
    // ML-DSA-87 and ML-KEM-1024 in pure JavaScript take tens of milliseconds per call.
    testTimeout: 30_000,
  },
});
