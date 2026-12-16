import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MISSING_KEY_MESSAGE } from "../../domain/centaur-read.ts";
import { loadAuthorizedReview, resetReviewCache } from "./client.server.ts";
import { createMemoryQuotaStore, installQuotaStoreForTests, resetQuotaForTests, SHARED_QUOTA_EXHAUSTED_MESSAGE, SHARED_QUOTA_UNAVAILABLE_MESSAGE, VISITOR_QUOTA_MESSAGE } from "./shared-quota.ts";
import { CONCURRENT_UPSTREAM_MESSAGE, HOURLY_BUDGET_MESSAGE, PUBLIC_LIVE_DISABLED_MESSAGE } from "./upstream-budget.ts";

describe("server centaur loader", () => {
  it("returns unavailable and does not fetch when CENTAUR_API_KEY is unset", async () => {
    const previous = process.env.CENTAUR_API_KEY;
    delete process.env.CENTAUR_API_KEY;
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview();
      assert.equal(snapshot.state, "unavailable");
      if (snapshot.state === "unavailable") assert.equal(snapshot.message, MISSING_KEY_MESSAGE);
      assert.equal("records" in snapshot, false);
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      if (previous === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previous;
    }
  });

  it("sends a stand-in key only on the request and does not retry a simulated 403", async () => {
    const previous = process.env.CENTAUR_API_KEY;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async (_input, init) => {
      calls += 1;
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-api-key"), "stand-in-key");
      return new Response(JSON.stringify({ success: false, error: { code: "FORBIDDEN", message: "hidden" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const snapshot = await loadAuthorizedReview();
      assert.equal(calls, 1);
      assert.equal(snapshot.state, "unavailable");
      if (snapshot.state === "unavailable") assert.match(snapshot.message, /permission/);
      assert.equal(JSON.stringify(snapshot).includes("stand-in-key"), false);
      assert.equal(JSON.stringify(snapshot).includes("hidden"), false);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      if (previous === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previous;
    }
  });

  it("refuses an over-long window before any request", async () => {
    const previous = process.env.CENTAUR_API_KEY;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-01T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "error");
      if (snapshot.state === "error") assert.match(snapshot.message, /48 hours/);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      if (previous === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previous;
    }
  });

  it("does not call Centaur from a hosted process unless public live is explicitly allowed", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    process.env.GROK_PROJECT_ID = "hosted";
    delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "unavailable");
      if (snapshot.state === "unavailable") assert.equal(snapshot.message, PUBLIC_LIVE_DISABLED_MESSAGE);
      assert.equal(JSON.stringify(snapshot).includes("stand-in-key"), false);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
    }
  });

  it("treats a Vercel process without GROK_PROJECT_ID as hosted and does not fetch", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousVercel = process.env.VERCEL;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    const previousQuota = process.env.CENTAUR_QUOTA_DATABASE_URL;
    const previousDatabase = process.env.DATABASE_URL;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    delete process.env.GROK_PROJECT_ID;
    process.env.VERCEL = "1";
    process.env.CENTAUR_ALLOW_PUBLIC_LIVE = "1";
    delete process.env.CENTAUR_QUOTA_DATABASE_URL;
    delete process.env.DATABASE_URL;
    resetQuotaForTests();
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "unavailable");
      if (snapshot.state === "unavailable") assert.equal(snapshot.message, SHARED_QUOTA_UNAVAILABLE_MESSAGE);
      assert.equal(JSON.stringify(snapshot).includes("stand-in-key"), false);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      resetQuotaForTests();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = previousVercel;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
      if (previousQuota === undefined) delete process.env.CENTAUR_QUOTA_DATABASE_URL;
      else process.env.CENTAUR_QUOTA_DATABASE_URL = previousQuota;
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
    }
  });

  it("stops after the process-local hourly budget and refuses a second in-flight window", async () => {
    const previous = process.env.CENTAUR_API_KEY;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ success: false, error: { code: "UNAUTHORIZED" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      for (let i = 0; i < 6; i += 1) {
        const snapshot = await loadAuthorizedReview({
          start: `2026-12-14T0${i}:00:00.000Z`,
          end: `2026-12-15T0${i}:00:00.000Z`,
        });
        assert.equal(snapshot.state, "unavailable");
      }
      assert.equal(calls, 6);
      const paused = await loadAuthorizedReview({
        start: "2026-12-13T00:00:00.000Z",
        end: "2026-12-14T00:00:00.000Z",
      });
      assert.equal(calls, 6);
      assert.equal(paused.state, "error");
      if (paused.state === "error") assert.equal(paused.message, HOURLY_BUDGET_MESSAGE);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      if (previous === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previous;
    }

    process.env.CENTAUR_API_KEY = "stand-in-key";
    resetReviewCache();
    let entered: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      entered();
      await gate;
      return new Response(JSON.stringify({ success: false, error: { code: "UNAUTHORIZED" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const first = loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      await started;
      const second = await loadAuthorizedReview({
        start: "2026-12-14T00:00:00.000Z",
        end: "2026-12-15T00:00:00.000Z",
      });
      assert.equal(calls, 1);
      assert.equal(second.state, "error");
      if (second.state === "error") assert.equal(second.message, CONCURRENT_UPSTREAM_MESSAGE);
      release();
      await first;
    } finally {
      release();
      globalThis.fetch = original;
      resetReviewCache();
      if (previous === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previous;
    }
  });

  it("does not call Centaur on a hosted deployment when public live is allowed but no shared budget exists", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    const previousQuota = process.env.CENTAUR_QUOTA_DATABASE_URL;
    const previousDatabase = process.env.DATABASE_URL;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    process.env.GROK_PROJECT_ID = "hosted";
    process.env.CENTAUR_ALLOW_PUBLIC_LIVE = "1";
    delete process.env.CENTAUR_QUOTA_DATABASE_URL;
    delete process.env.DATABASE_URL;
    resetQuotaForTests();
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "unavailable");
      if (snapshot.state === "unavailable") assert.equal(snapshot.message, SHARED_QUOTA_UNAVAILABLE_MESSAGE);
      assert.equal(JSON.stringify(snapshot).includes("stand-in-key"), false);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      resetQuotaForTests();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
      if (previousQuota === undefined) delete process.env.CENTAUR_QUOTA_DATABASE_URL;
      else process.env.CENTAUR_QUOTA_DATABASE_URL = previousQuota;
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
    }
  });

  it("charges each hosted upstream call and stops before the next fetch when the shared budget is used", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    process.env.GROK_PROJECT_ID = "hosted";
    process.env.CENTAUR_ALLOW_PUBLIC_LIVE = "1";
    const store = createMemoryQuotaStore();
    let reserved = 0;
    installQuotaStoreForTests({
      acquireInflight: (now, leaseMs) => store.acquireInflight(now, leaseMs),
      releaseInflight: () => store.releaseInflight(),
      async reserve(input) {
        reserved += 1;
        if (reserved > 2) return { ok: false, scope: "global" };
        return store.reserve(input);
      },
    });
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async (input) => {
      calls += 1;
      const url = String(input);
      assert.equal(url.includes("stand-in-key"), false);
      if (url.includes("/assets")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: { results: [{ id: 1, symbol: "BTC", slug: "btc" }], meta: { hasMore:false } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ success: false, error: { code: "SERVER", message: "hidden-provider" } }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 2);
      assert.equal(reserved, 3);
      assert.equal(snapshot.state, "error");
      if (snapshot.state === "error") assert.equal(snapshot.message, SHARED_QUOTA_EXHAUSTED_MESSAGE);
      assert.equal(JSON.stringify(snapshot).includes("hidden-provider"), false);
      assert.equal(JSON.stringify(snapshot).includes("stand-in-key"), false);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      resetQuotaForTests();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
    }
  });

  it("does not send a hosted call when the shared budget store fails, and hides the store error", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    process.env.GROK_PROJECT_ID = "hosted";
    process.env.CENTAUR_ALLOW_PUBLIC_LIVE = "1";
    installQuotaStoreForTests({
      async acquireInflight() {
        throw new Error("PRIVATE_DATABASE_ERROR");
      },
      async releaseInflight() {
        return undefined;
      },
      async reserve() {
        return { ok: true };
      },
    });
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "error");
      const body = JSON.stringify(snapshot);
      assert.equal(body.includes("PRIVATE_DATABASE_ERROR"), false);
      assert.equal(body.includes("postgres"), false);
      if (snapshot.state === "error") assert.equal(snapshot.message, SHARED_QUOTA_UNAVAILABLE_MESSAGE);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      resetQuotaForTests();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
    }
  });

  it("stops a hosted visitor before another fetch when that visitor bucket is used", async () => {
    const previousKey = process.env.CENTAUR_API_KEY;
    const previousProject = process.env.GROK_PROJECT_ID;
    const previousAllow = process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
    process.env.CENTAUR_API_KEY = "stand-in-key";
    process.env.GROK_PROJECT_ID = "hosted";
    process.env.CENTAUR_ALLOW_PUBLIC_LIVE = "1";
    installQuotaStoreForTests({
      async acquireInflight() {
        return true;
      },
      async releaseInflight() {
        return undefined;
      },
      async reserve() {
        return { ok: false, scope: "visitor" };
      },
    });
    resetReviewCache();
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    try {
      const snapshot = await loadAuthorizedReview({
        start: "2026-12-15T00:00:00.000Z",
        end: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(calls, 0);
      assert.equal(snapshot.state, "error");
      if (snapshot.state === "error") assert.equal(snapshot.message, VISITOR_QUOTA_MESSAGE);
    } finally {
      globalThis.fetch = original;
      resetReviewCache();
      resetQuotaForTests();
      if (previousKey === undefined) delete process.env.CENTAUR_API_KEY;
      else process.env.CENTAUR_API_KEY = previousKey;
      if (previousProject === undefined) delete process.env.GROK_PROJECT_ID;
      else process.env.GROK_PROJECT_ID = previousProject;
      if (previousAllow === undefined) delete process.env.CENTAUR_ALLOW_PUBLIC_LIVE;
      else process.env.CENTAUR_ALLOW_PUBLIC_LIVE = previousAllow;
    }
  });
});

