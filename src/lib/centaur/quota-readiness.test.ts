import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { readQuotaReadiness, resetQuotaReadinessForTests } from "./quota-readiness.ts";

const KEYS = ["DATABASE_URL", "CENTAUR_QUOTA_DATABASE_URL"] as const;
const saved = new Map<string, string | undefined>();

describe("quota readiness without a database URL", () => {
  afterEach(() => {
    for (const key of KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    saved.clear();
    resetQuotaReadinessForTests();
  });

  it("reports configuration absent and does not claim an embedded database", async () => {
    for (const key of KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
    resetQuotaReadinessForTests();
    const result = await readQuotaReadiness("0123456789ab");
    assert.deepEqual(result, { database: "absent", enforcement: "not-applicable" });
  });
});
