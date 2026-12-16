import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acquireInflightInTransaction, reserveInTransaction } from "./postgres-quota.ts";
import {
  createMemoryQuotaStore,
  GLOBAL_UPSTREAM_CALLS_PER_HOUR,
  pruneAndAdmit,
  quotaDatabaseUrl,
  resetQuotaForTests,
  sharedQuotaConfigured,
  VISITOR_UPSTREAM_CALLS_PER_HOUR,
} from "./shared-quota.ts";

describe("shared upstream quota", () => {
  it("drops a stamp exactly one window old and admits the next call", () => {
    const first = pruneAndAdmit([], [], {
      now: 0,
      visitorKey: "a",
      windowMs: 1_000,
      globalLimit: 1,
      visitorLimit: 1,
    });
    assert.equal(first.admit, true);
    const next = pruneAndAdmit(first.globalStamps, first.visitorStamps, {
      now: 1_000,
      visitorKey: "a",
      windowMs: 1_000,
      globalLimit: 1,
      visitorLimit: 1,
    });
    assert.equal(next.admit, true);
    assert.deepEqual(next.globalStamps, [1_000]);
  });

  it("refuses the global bucket before the visitor bucket", () => {
    const denied = pruneAndAdmit([10], [], {
      now: 20,
      visitorKey: "a",
      windowMs: 1_000,
      globalLimit: 1,
      visitorLimit: 5,
    });
    assert.equal(denied.admit, false);
    assert.equal(denied.scope, "global");
    assert.deepEqual(denied.globalStamps, [10]);
  });

  it("lets only one of many parallel reservations take the last global slot", async () => {
    const store = createMemoryQuotaStore();
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        store.reserve({
          now: 50,
          visitorKey: "same",
          windowMs: 1_000,
          globalLimit: 1,
          visitorLimit: 20,
        }),
      ),
    );
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(results.filter((result) => !result.ok && result.scope === "global").length, 19);
  });

  it("lets only one parallel investigation hold the in-flight lease", async () => {
    const store = createMemoryQuotaStore();
    const results = await Promise.all([
      store.acquireInflight(0, 1_000),
      store.acquireInflight(0, 1_000),
    ]);
    assert.deepEqual(results.filter(Boolean), [true]);
    assert.equal(await store.acquireInflight(999, 1_000), false);
    assert.equal(await store.acquireInflight(1_000, 1_000), true);
  });

  it("keeps the documented call budget under the account allowance", () => {
    assert.equal(GLOBAL_UPSTREAM_CALLS_PER_HOUR <= 48, true);
    assert.equal(VISITOR_UPSTREAM_CALLS_PER_HOUR < GLOBAL_UPSTREAM_CALLS_PER_HOUR, true);
  });

  it("uses a dedicated quota URL before the platform database", () => {
    const previousQuota = process.env.CENTAUR_QUOTA_DATABASE_URL;
    const previousDatabase = process.env.DATABASE_URL;
    resetQuotaForTests();
    try {
      process.env.CENTAUR_QUOTA_DATABASE_URL = "dedicated-test-store";
      process.env.DATABASE_URL = "default-test-store";
      assert.equal(quotaDatabaseUrl(), "dedicated-test-store");
      assert.equal(sharedQuotaConfigured(), true);
      delete process.env.CENTAUR_QUOTA_DATABASE_URL;
      assert.equal(quotaDatabaseUrl(), "default-test-store");
      process.env.DATABASE_URL = "   ";
      assert.equal(quotaDatabaseUrl(), undefined);
      assert.equal(sharedQuotaConfigured(), false);
    } finally {
      if (previousQuota === undefined) delete process.env.CENTAUR_QUOTA_DATABASE_URL;
      else process.env.CENTAUR_QUOTA_DATABASE_URL = previousQuota;
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
      resetQuotaForTests();
    }
  });
});

describe("postgres quota transaction", () => {
  const lease = { owner: "unit", prefix: "" };
  function fakeClient() {
    const rows = new Map<
      string,
      { stamps: number[]; inflight: number; inflight_until: number; lease_owner?: string }
    >();
    const queries: string[] = [];
    return {
      queries,
      rows,
      client: {
        async query(text: string, params: unknown[] = []) {
          queries.push(text);
          if (text.startsWith("INSERT")) {
            const bucket = String(params[0]);
            if (!rows.has(bucket)) rows.set(bucket, { stamps: [], inflight: 0, inflight_until: 0 });
            return { rows: [] };
          }
          if (text.includes("FOR UPDATE") && text.includes("stamps")) {
            const wanted = params.map(String);
            return {
              rows: wanted
                .filter((bucket) => rows.has(bucket))
                .map((bucket) => ({ bucket, db_now: "10", ...rows.get(bucket)! })),
            };
          }
          if (text.includes("FOR UPDATE")) {
            const bucket = String(params[0]);
            const row = rows.get(bucket);
            return { rows: row ? [{ bucket, db_now: "10", ...row }] : [] };
          }
          if (text.includes("SET stamps")) {
            const bucket = String(params[0]);
            rows.get(bucket)!.stamps = JSON.parse(String(params[2])) as number[];
            rows.get(String(params[1]))!.stamps = JSON.parse(String(params[3])) as number[];
            return { rows: [] };
          }
          if (text.includes("SET inflight")) {
            const bucket = String(params[0]);
            rows.get(bucket)!.lease_owner = String(params[2]);
            rows.get(bucket)!.inflight = 1;
            rows.get(bucket)!.inflight_until = Number(params[1]);
            return { rows: [] };
          }
          return { rows: [] };
        },
      },
    };
  }

  it("locks both buckets and charges one call", async () => {
    const db = fakeClient();
    const input = {
      now: 5,
      visitorKey: "a".repeat(16),
      windowMs: 1_000,
      globalLimit: 2,
      visitorLimit: 2,
    };
    await acquireInflightInTransaction(db.client, 1000, lease);
    await assert.rejects(reserveInTransaction(db.client, input, { ...lease, owner: "stale" }));
    const first = await reserveInTransaction(db.client, input, lease);
    const second = await reserveInTransaction(
      db.client,
      { ...input, globalLimit: 1, visitorLimit: 2 },
      lease,
    );
    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.scope, "global");
    assert.equal(
      db.queries.some((query) => query.includes("ORDER BY bucket FOR UPDATE")),
      true,
    );
    assert.equal(db.rows.get("global")?.stamps.length, 1);
  });

  it("refuses a second in-flight lease until the first expires", async () => {
    const db = fakeClient();
    assert.equal(await acquireInflightInTransaction(db.client, 1_000, lease), true);
    assert.equal(await acquireInflightInTransaction(db.client, 1_000, lease), false);
    db.rows.get("global")!.inflight_until = 10;
    assert.equal(await acquireInflightInTransaction(db.client, 1_000, lease), true);
  });

  it("does not admit a call when the transaction fails", async () => {
    const client = {
      async query(text: string) {
        if (text === "BEGIN") return { rows: [] };
        if (text === "ROLLBACK") return { rows: [] };
        throw new Error("PRIVATE_DATABASE_ERROR");
      },
    };
    await assert.rejects(() =>
      reserveInTransaction(
        client,
        {
          now: 1,
          visitorKey: "abcdef0123456789",
          windowMs: 1_000,
          globalLimit: 1,
          visitorLimit: 1,
        },
        lease,
      ),
    );
  });
});
