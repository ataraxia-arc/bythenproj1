import { getRequest } from "@tanstack/react-start/server";
import {
  executeCentaurRead,
  MISSING_KEY_MESSAGE,
  REVIEW_SYMBOLS,
  reviewWindow,
  validateAcquisition,
  type CentaurHttpResult,
} from "../../domain/centaur-read.ts";
import type { ProviderSnapshot } from "../../domain/types.ts";
import { env, isMultiInstanceHost } from "../env.server.ts";
import { createReviewCache } from "./review-cache.ts";
import {
  hashVisitorMaterial,
  INFLIGHT_LEASE_MS,
  messageForReserve,
  QuotaStop,
  resolveQuotaStore,
  SHARED_QUOTA_UNAVAILABLE_MESSAGE,
  GLOBAL_UPSTREAM_CALLS_PER_HOUR,
  QUOTA_WINDOW_MS,
  VISITOR_UPSTREAM_CALLS_PER_HOUR,
  type QuotaStore,
  type ReserveResult,
} from "./shared-quota.ts";
import {
  CONCURRENT_UPSTREAM_MESSAGE,
  createUpstreamBudget,
  HOURLY_BUDGET_MESSAGE,
  LIVE_BUDGET_WINDOW_MS,
  LIVE_INVESTIGATIONS_PER_HOUR,
  PUBLIC_LIVE_DISABLED_MESSAGE,
} from "./upstream-budget.ts";

const reviewCache = createReviewCache(45_000);
const upstreamBudget = createUpstreamBudget(LIVE_INVESTIGATIONS_PER_HOUR, LIVE_BUDGET_WINDOW_MS);
let upstreamActive = 0;

export function resetReviewCache(): void {
  reviewCache.reset();
  upstreamBudget.reset();
  upstreamActive = 0;
}

function visitorKey(): string {
  let forwarded = "";

  try {
    const request = getRequest();
    forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  } catch {
    forwarded = "";
  }
  return hashVisitorMaterial(forwarded || "unknown");
}

async function meteredRequest(
  path: "/assets" | "/feed",
  query: Readonly<Record<string, string>>,
  apiKey: string,
  store: QuotaStore,
  deadline: AbortSignal,
): Promise<CentaurHttpResult> {
  let decision: ReserveResult;
  try {
    decision = await store.reserve({
      now: Date.now(),
      visitorKey: visitorKey(),
      windowMs: QUOTA_WINDOW_MS,
      globalLimit: GLOBAL_UPSTREAM_CALLS_PER_HOUR,
      visitorLimit: VISITOR_UPSTREAM_CALLS_PER_HOUR,
    });
  } catch {
    throw new QuotaStop(SHARED_QUOTA_UNAVAILABLE_MESSAGE);
  }
  if (!decision.ok) throw new QuotaStop(messageForReserve(decision));
  return centaurRequest(path, query, apiKey, deadline);
}

function publicLiveBlocked(): boolean {
  if (!isMultiInstanceHost()) return false;
  return env("CENTAUR_ALLOW_PUBLIC_LIVE") !== "1";
}

function parseRetryAfter(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const seconds = Number(value.trim());
  return Number.isFinite(seconds) ? seconds : null;
}

async function readBounded(response: Response) {
  const max = 2_000_000;
  if (!response.body || Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let json = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    json += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(json + decoder.decode()) as unknown;
  } catch {
    return null;
  }
}

async function centaurRequest(
  path: "/assets" | "/feed",
  query: Readonly<Record<string, string>>,
  apiKey: string,
  deadline: AbortSignal,
): Promise<CentaurHttpResult> {
  const url = new URL(`https://api.centaur.io/v2${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json", "x-api-key": apiKey },
      redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(12_000)]),
    });
    const json = await readBounded(response);
    return {
      status: response.status,
      json,
      retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      status: 0,
      json: null,
      retryAfterSeconds: null,
      failure: timedOut ? "timeout" : "network",
    };
  }
}

function logRead(snapshot: ProviderSnapshot, ms: number): void {
  const ready = snapshot.state === "ready";
  console.info(
    JSON.stringify({
      source: "by-then",
      outcome: snapshot.state,
      pages: ready ? (snapshot.coverage.retrieval?.pagesRead ?? 0) : 0,
      records: ready ? snapshot.records.length : 0,
      ms,
    }),
  );
}

/** Server-only. The key stays in this module and is never returned. */
export async function loadAuthorizedReview(
  plan?: { start: string; end: string } | null,
): Promise<ProviderSnapshot> {
  if (publicLiveBlocked()) {
    return { state: "unavailable", mode: "live", message: PUBLIC_LIVE_DISABLED_MESSAGE };
  }
  const hosted = isMultiInstanceHost();
  const store = hosted ? await resolveQuotaStore() : null;
  if (hosted && !store) {
    return { state: "unavailable", mode: "live", message: SHARED_QUOTA_UNAVAILABLE_MESSAGE };
  }
  const apiKey = env("CENTAUR_API_KEY");
  if (!apiKey) {
    reviewCache.reset();
    return { state: "unavailable", mode: "live", message: MISSING_KEY_MESSAGE };
  }
  const now = new Date();
  const window =
    plan?.start && plan?.end ? { start: plan.start, end: plan.end } : reviewWindow(now);
  const planCheck = validateAcquisition({
    symbols: REVIEW_SYMBOLS,
    start: window.start,
    end: window.end,
  });
  if (!planCheck.ok) {
    return { state: "error", mode: "live", message: planCheck.message };
  }
  const key = `${REVIEW_SYMBOLS.join(",")}|${window.start}|${window.end}`;
  const started = Date.now();
  const snapshot = await reviewCache.load(
    async () => {
      if (upstreamActive > 0) {
        return { state: "error", mode: "live", message: CONCURRENT_UPSTREAM_MESSAGE };
      }
      if (!upstreamBudget.tryTake(Date.now())) {
        return { state: "error", mode: "live", message: HOURLY_BUDGET_MESSAGE };
      }
      upstreamActive += 1;
      let leased = false;
      try {
        if (store) {
          try {
            leased = await store.acquireInflight(Date.now(), INFLIGHT_LEASE_MS);
          } catch {
            return { state: "error", mode: "live", message: SHARED_QUOTA_UNAVAILABLE_MESSAGE };
          }
          if (!leased) {
            return { state: "error", mode: "live", message: CONCURRENT_UPSTREAM_MESSAGE };
          }
        }
        const deadline = AbortSignal.timeout(45_000);
        return await executeCentaurRead({
          apiKeyPresent: true,
          now,
          symbols: REVIEW_SYMBOLS,
          window,
          transport: (path, query) => {
            if (deadline.aborted)
              throw new QuotaStop("The review timed out. Try a shorter interval.");
            return store
              ? meteredRequest(path, query, apiKey, store, deadline)
              : centaurRequest(path, query, apiKey, deadline);
          },
        });
      } catch (error) {
        if (error instanceof QuotaStop) {
          return { state: "error", mode: "live", message: error.message };
        }
        return { state: "error", mode: "live", message: "The records could not be loaded." };
      } finally {
        upstreamActive -= 1;
        if (leased && store) await store.releaseInflight().catch(() => undefined);
      }
    },
    started,
    key,
  );
  logRead(snapshot, Date.now() - started);
  return snapshot;
}
