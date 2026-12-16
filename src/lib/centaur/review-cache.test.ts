import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProviderSnapshot } from "../../domain/types.ts";
import { createReviewCache } from "./review-cache.ts";

const ready: ProviderSnapshot = {
  state: "ready",
  mode: "live",
  records: [],
  coverage: {
    mode: "centaur",
    assets: ["BTC"],
    directions: ["long"],
    windowStart: "2026-12-16T00:00:00.000Z",
    windowEnd: "2026-12-16T12:00:00.000Z",
    statement: "Simulated cache fixture. Not a Centaur response.",
  },
  provenance: {
    origin: "centaur",
    adapterId: "test",
    label: "test",
    statement: "Simulated.",
  },
};

const failed: ProviderSnapshot = { state: "error", mode: "live", message: "Simulated failure." };

describe("process-local review cache", () => {
  it("shares one in-flight read and reuses only a ready snapshot inside the ttl", async () => {
    const cache = createReviewCache(1_000);
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = cache.load(async () => {
      calls += 1;
      await gate;
      return ready;
    }, 10);
    const second = cache.load(async () => {
      calls += 1;
      return ready;
    }, 10);
    release();
    const [left, right] = await Promise.all([first, second]);
    assert.equal(left, right);
    assert.equal(calls, 1);
    await cache.load(async () => {
      calls += 1;
      return ready;
    }, 20);
    assert.equal(calls, 1);
    await cache.load(async () => {
      calls += 1;
      return ready;
    }, 1_010);
    assert.equal(calls, 2);
  });

  it("does not cache an error, and a reset drops a stale completion", async () => {
    const cache = createReviewCache(45_000);
    let errors = 0;
    await cache.load(async () => {
      errors += 1;
      return failed;
    }, 10);
    await cache.load(async () => {
      errors += 1;
      return failed;
    }, 20);
    assert.equal(errors, 2);

    let release: (snapshot: ProviderSnapshot) => void = () => {};
    const stale = cache.load(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      30,
    );
    cache.reset();
    let freshCalls = 0;
    const fresh = cache.load(async () => {
      freshCalls += 1;
      return ready;
    }, 40);
    release(failed);
    assert.equal((await stale).state, "error");
    assert.equal((await fresh).state, "ready");
    await cache.load(async () => {
      freshCalls += 1;
      return ready;
    }, 50);
    assert.equal(freshCalls, 1);
  });

  it("does not reuse a ready snapshot for a different acquisition key", async () => {
    const cache = createReviewCache(45_000);
    let calls = 0;
    await cache.load(async () => {
      calls += 1;
      return ready;
    }, 10, "btc|a");
    await cache.load(async () => {
      calls += 1;
      return ready;
    }, 20, "btc|b");
    assert.equal(calls, 2);
    await cache.load(async () => {
      calls += 1;
      return ready;
    }, 30, "btc|b");
    assert.equal(calls, 2);
  });
});
