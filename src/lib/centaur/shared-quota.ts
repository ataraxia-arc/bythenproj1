import { createHash } from "node:crypto";

/**
 * Deployment-wide Centaur budget.
 *
 * One investigation is several upstream calls (directory, feed pages, and a
 * short retry). These limits count calls, not finished investigations.
 * 48 calls/hour is far under the documented 1000-request account allowance.
 * A visitor gets one bounded review plus a few retries, not a second full read.
 * The in-flight lease is global: two instances cannot both pass a local check
 * and then both call Centaur.
 */

export const GLOBAL_UPSTREAM_CALLS_PER_HOUR = 48;
export const VISITOR_UPSTREAM_CALLS_PER_HOUR = 12;
export const QUOTA_WINDOW_MS = 60 * 60 * 1000;
export const INFLIGHT_LEASE_MS = 210_000;

export const SHARED_QUOTA_UNAVAILABLE_MESSAGE =
  "Live Centaur stays off because the shared request budget is not available.";

export const SHARED_QUOTA_EXHAUSTED_MESSAGE =
  "Live reads are paused because the deployment-wide Centaur request budget is used.";

export const VISITOR_QUOTA_MESSAGE =
  "Live reads are paused for this visitor because their hourly Centaur request budget is used.";

export class QuotaStop extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaStop";
  }
}

export type ReserveInput = {
  now: number;
  visitorKey: string;
  windowMs: number;
  globalLimit: number;
  visitorLimit: number;
};

export type ReserveResult = { ok: true } | { ok: false; scope: "global" | "visitor" | "unavailable" };

export type Admission = {
  admit: boolean;
  scope?: "global" | "visitor";
  globalStamps: number[];
  visitorStamps: number[];
};

/** Pure sliding-window decision. Callers must hold the bucket lock first. */
export function pruneAndAdmit(globalStamps: readonly number[], visitorStamps: readonly number[], input: ReserveInput): Admission {
  const expiredAt = input.now - input.windowMs;
  const nextGlobal = globalStamps.filter((stamp) => stamp > expiredAt);
  const nextVisitor = visitorStamps.filter((stamp) => stamp > expiredAt);
  if (nextGlobal.length >= input.globalLimit) {
    return { admit: false, scope: "global", globalStamps: nextGlobal, visitorStamps: nextVisitor };
  }
  if (nextVisitor.length >= input.visitorLimit) {
    return { admit: false, scope: "visitor", globalStamps: nextGlobal, visitorStamps: nextVisitor };
  }
  nextGlobal.push(input.now);
  nextVisitor.push(input.now);
  return { admit: true, globalStamps: nextGlobal, visitorStamps: nextVisitor };
}

export function messageForReserve(result: ReserveResult): string {
  if (result.ok) return "";
  if (result.scope === "visitor") return VISITOR_QUOTA_MESSAGE;
  if (result.scope === "global") return SHARED_QUOTA_EXHAUSTED_MESSAGE;
  return SHARED_QUOTA_UNAVAILABLE_MESSAGE;
}

export function hashVisitorMaterial(material: string): string {
  return createHash("sha256").update(material).digest("hex").slice(0, 16);
}

export interface QuotaStore {
  reserve(input: ReserveInput): Promise<ReserveResult>;
  acquireInflight(now: number, leaseMs: number): Promise<boolean>;
  releaseInflight(): Promise<void>;
}

type MemoryState = {
  globalStamps: number[];
  visitors: Map<string, number[]>;
  inflightHeld: boolean;
  inflightUntil: number;
};

/** Serializes mutations the way a row lock would. One process only; tests use it as the lock model. */
export function createMemoryQuotaStore(): QuotaStore {
  const state: MemoryState = {
    globalStamps: [],
    visitors: new Map(),
    inflightHeld: false,
    inflightUntil: 0,
  };
  let chain: Promise<unknown> = Promise.resolve();

  function exclusive<T>(fn: () => T): Promise<T> {
    const run = chain.then(() => fn());
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    reserve(input) {
      return exclusive(() => {
        const visitorStamps = state.visitors.get(input.visitorKey) ?? [];
        const decision = pruneAndAdmit(state.globalStamps, visitorStamps, input);
        state.globalStamps = decision.globalStamps;
        state.visitors.set(input.visitorKey, decision.visitorStamps);
        if (!decision.admit) return { ok: false, scope: decision.scope ?? "global" };
        return { ok: true };
      });
    },
    acquireInflight(now, leaseMs) {
      return exclusive(() => {
        if (state.inflightHeld && now < state.inflightUntil) return false;
        state.inflightHeld = true;
        state.inflightUntil = now + leaseMs;
        return true;
      });
    },
    releaseInflight() {
      return exclusive(() => {
        state.inflightHeld = false;
        state.inflightUntil = 0;
      });
    },
  };
}

let testStore: QuotaStore | null | undefined;

/** `undefined` means "use the configured store". `null` means "no store". */
export function installQuotaStoreForTests(store: QuotaStore | null | undefined): void {
  testStore = store;
}

export function resetQuotaForTests(): void {
  testStore = undefined;
}

export function sharedQuotaConfigured(): boolean {
  if (testStore !== undefined) return testStore !== null;
  return Boolean(quotaDatabaseUrl());
}

/** Dedicated quota URL wins. The platform database is the fallback. */
export function quotaDatabaseUrl(): string | undefined {
  const dedicated = process.env.CENTAUR_QUOTA_DATABASE_URL?.trim();
  if (dedicated) return dedicated;
  const platform = process.env.DATABASE_URL?.trim();
  return platform || undefined;
}

export async function resolveQuotaStore(): Promise<QuotaStore | null> {
  if (testStore !== undefined) return testStore;
  const url = quotaDatabaseUrl();
  if (!url) return null;
  try {
    const { RELEASE_ID } = await import("../release.ts");
    const { readQuotaReadiness } = await import("./quota-readiness.ts");
    const status = await readQuotaReadiness(RELEASE_ID);
    if (status.enforcement !== "recorded") return null;
    const { getPostgresQuotaStore } = await import("./postgres-quota.ts");
    return await getPostgresQuotaStore(url);
  } catch {
    return null;
  }
}
