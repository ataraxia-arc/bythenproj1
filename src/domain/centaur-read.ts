import {
  assessFeedRetrieval,
  normalizeTradeFeed,
  publicationTimeFromFeedGroup,
} from "./centaur-contract.ts";
import { isoToHm } from "./time.ts";
import type { ClaimDraft, CoverageDeclaration, ProviderSnapshot, SourceRecord } from "./types.ts";

export const REVIEW_SYMBOLS = ["BTC", "ETH", "SOL"] as const;
export const FEED_PAGE_LIMIT = 100;
export const MAX_FEED_PAGES = 2;
export const MAX_REVIEW_MS = 48 * 60 * 60 * 1000;

export function validateAcquisition(input: {
  symbols: readonly string[];
  start: string;
  end: string;
}): { ok: true } | { ok: false; message: string } {
  if (input.symbols.length < 1 || input.symbols.length > REVIEW_SYMBOLS.length) {
    return {
      ok: false,
      message: "Choose one to three supported assets. The request was not sent.",
    };
  }
  for (const symbol of input.symbols) {
    if (!REVIEW_SYMBOLS.includes(symbol as (typeof REVIEW_SYMBOLS)[number])) {
      return {
        ok: false,
        message: `${symbol} is outside the supported review set (BTC, ETH, SOL). The request was not rewritten or sent.`,
      };
    }
  }
  const start = Date.parse(input.start);
  const end = Date.parse(input.end);
  if (!publicationTimeFromFeedGroup(input.start) || !publicationTimeFromFeedGroup(input.end)) {
    return {
      ok: false,
      message: "Review bounds must be absolute UTC instants. The request was not sent.",
    };
  }
  if (start > end) {
    return {
      ok: false,
      message: "Review start must be at or before the review end. The interval was not rewritten.",
    };
  }
  if (end - start > MAX_REVIEW_MS) {
    return {
      ok: false,
      message:
        "The review is longer than 48 hours. Narrow the interval. It was not rewritten or sent.",
    };
  }
  return { ok: true };
}

export const MISSING_KEY_MESSAGE = "Centaur access is not configured on this server.";

export type CentaurHttpResult = {
  status: number;
  json: unknown;
  retryAfterSeconds: number | null;
  failure?: "timeout" | "network" | null;
};

export type CentaurTransport = (
  path: "/assets" | "/feed",
  query: Readonly<Record<string, string>>,
) => Promise<CentaurHttpResult>;

type AssetCandidate = { id: number; slug: string | null; assetClass: string | null };

type CallOutcome =
  | { kind: "ok"; results: unknown[]; meta: Record<string, unknown>; requestId: string | null }
  | { kind: "unavailable"; reason: string }
  | { kind: "invalid"; candidates: AssetCandidate[] }
  | { kind: "retry"; retryAfterSeconds: number | null }
  | { kind: "provider"; reason: string; rateLimited?: boolean };

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function reviewWindow(now: Date): { start: string; end: string } {
  const endMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
    0,
    0,
    0,
  );
  return {
    start: new Date(endMs - 48 * 60 * 60 * 1000).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

export function draftFromCoverage(coverage: CoverageDeclaration, asset: string): ClaimDraft {
  const endMs = Date.parse(coverage.windowEnd);
  const startMs = Date.parse(coverage.windowStart);
  const cutoffMs = Number.isNaN(endMs) ? startMs : Math.max(startMs, endMs - 12 * 60 * 60 * 1000);
  const cutoffIso = new Date(cutoffMs).toISOString();
  const endDate = coverage.windowEnd.slice(0, 10);
  const startDate = coverage.windowStart.slice(0, 10);
  const endHm = isoToHm(coverage.windowEnd) || "00:00";
  const startHm = startDate === endDate ? isoToHm(coverage.windowStart) || "00:00" : "00:00";
  return {
    asset,
    direction: "long",
    start: startHm,
    cutoff: isoToHm(cutoffIso) || endHm,
    reviewEnd: endHm,
    countRaw: "3",
    sessionDate: endDate,
    startIso: coverage.windowStart,
    cutoffIso,
    reviewEndIso: coverage.windowEnd,
  };
}

function readCandidates(json: unknown): AssetCandidate[] {
  const error = asObject(asObject(json)?.error);
  const details = asObject(error?.details);
  const list = details && Array.isArray(details.candidates) ? details.candidates : [];
  const candidates: AssetCandidate[] = [];
  for (const item of list) {
    const row = asObject(item);
    const id = row ? asInt(row.id) : null;
    if (!row || id === null) continue;
    candidates.push({
      id,
      slug: typeof row.slug === "string" ? row.slug : null,
      assetClass: typeof row.assetClass === "string" ? row.assetClass : null,
    });
    if (candidates.length === 5) break;
  }
  return candidates;
}

export function classifyCentaurResponse(
  status: number,
  json: unknown,
  failure?: CentaurHttpResult["failure"],
): CallOutcome {
  if (status === 0) {
    if (failure === "timeout")
      return { kind: "provider", reason: "The Centaur request timed out." };
    if (failure === "network")
      return { kind: "provider", reason: "The Centaur request was interrupted before a response." };
    return { kind: "provider", reason: "The Centaur request timed out or did not complete." };
  }
  if (status === 401) {
    return { kind: "unavailable", reason: "Centaur rejected the server credential." };
  }
  if (status === 403) {
    return { kind: "unavailable", reason: "Centaur refused the read for lack of permission." };
  }
  if (status === 429) return { kind: "retry", retryAfterSeconds: null };
  if (status === 400 || status === 422)
    return { kind: "invalid", candidates: readCandidates(json) };
  if (status !== 200) return { kind: "provider", reason: "Centaur returned an unexpected status." };
  const body = asObject(json);
  const data = body ? asObject(body.data) : null;
  const results = data && Array.isArray(data.results) ? data.results : null;
  const meta = data ? asObject(data.meta) : null;
  if (!body || body.success !== true || !results || !meta) {
    return {
      kind: "provider",
      reason: "Centaur returned a response that did not match the expected envelope.",
    };
  }
  const requestId = typeof body.requestId === "string" ? body.requestId : null;
  return { kind: "ok", results, meta, requestId };
}

function withRetryAfter(outcome: CallOutcome, seconds: number | null): CallOutcome {
  if (outcome.kind === "retry") return { kind: "retry", retryAfterSeconds: seconds };
  return outcome;
}

async function callBounded(
  transport: CentaurTransport,
  sleep: (ms: number) => Promise<void>,
  path: "/assets" | "/feed",
  query: Readonly<Record<string, string>>,
): Promise<CallOutcome> {
  const first = await transport(path, query);
  const initial = withRetryAfter(
    classifyCentaurResponse(first.status, first.json, first.failure),
    first.retryAfterSeconds,
  );
  if (initial.kind !== "retry") return initial;
  const wait = initial.retryAfterSeconds;
  if (wait === null || wait < 0 || wait > 2) {
    return {
      kind: "provider",
      rateLimited: true,
      reason:
        "Centaur rate-limited the read. Retry-After was missing or longer than the allowed pause.",
    };
  }
  await sleep(wait * 1000);
  const second = await transport(path, query);
  const again = classifyCentaurResponse(second.status, second.json, second.failure);
  if (again.kind === "retry")
    return {
      kind: "provider",
      rateLimited: true,
      reason: "Centaur rate-limited the read. It was not retried again.",
    };
  return again;
}

function sameSymbol(asset: Record<string, unknown>, symbol: string): boolean {
  const wanted = symbol.toUpperCase();
  const ticker = typeof asset.symbol === "string" ? asset.symbol.toUpperCase() : "";
  const slug = typeof asset.slug === "string" ? asset.slug.toUpperCase() : "";
  return ticker === wanted || slug === wanted;
}

type ResolvedAsset = { id: number; symbol: string };

function resolveOne(
  symbol: string,
  outcome: CallOutcome,
): {
  asset?: ResolvedAsset;
  withheld?: string;
  stop?: "unavailable" | "provider";
  message?: string;
} {
  if (outcome.kind === "unavailable") return { stop: "unavailable", message: outcome.reason };
  if (outcome.kind === "provider" || outcome.kind === "retry") return { stop: "provider" };
  if (outcome.kind === "invalid") {
    const listed = outcome.candidates
      .map((item) => `id ${item.id}${item.slug ? ` slug ${item.slug}` : ""}`)
      .join("; ");
    return {
      withheld: listed
        ? `${symbol} is ambiguous in the Centaur directory. No candidate was selected. ${listed}.`
        : `${symbol} was rejected by the Centaur directory. No candidate was selected.`,
    };
  }
  if (outcome.meta.hasMore !== false)
    return { withheld: symbol + " directory is incomplete. No candidate was selected." };
  const matches = outcome.results.filter((item) => {
    const row = asObject(item);
    return row ? sameSymbol(row, symbol) : false;
  });
  if (matches.length !== 1) {
    return {
      withheld:
        matches.length === 0
          ? `No Centaur asset with symbol or slug ${symbol} was returned. Nothing was selected.`
          : `${symbol} matched ${matches.length} Centaur assets. No candidate was selected.`,
    };
  }
  const row = asObject(matches[0]);
  const id = row ? asInt(row.id) : null;
  const ticker = row && typeof row.symbol === "string" ? row.symbol : "";
  if (!row || id === null || ticker.toUpperCase() !== symbol) {
    return {
      withheld: `${symbol} returned a directory row that could not be identified. Nothing was selected.`,
    };
  }
  return { asset: { id, symbol } };
}

function appliedBounds(meta: Record<string, unknown>): {
  start: string | null;
  end: string | null;
} {
  const range = asObject(meta.appliedTimeRange);
  return {
    start: range && typeof range.startTime === "string" ? range.startTime : null,
    end: range && typeof range.endTime === "string" ? range.endTime : null,
  };
}

export async function executeCentaurRead(input: {
  apiKeyPresent: boolean;
  now: Date;
  transport: CentaurTransport;
  sleep?: (ms: number) => Promise<void>;
  symbols?: readonly string[];
  /** When omitted, the window is the 48 hours ending at the last completed UTC hour. */
  window?: { start: string; end: string };
}): Promise<ProviderSnapshot> {
  if (!input.apiKeyPresent) {
    return { state: "unavailable", mode: "live", message: MISSING_KEY_MESSAGE };
  }

  const sleep = input.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const symbols = input.symbols ?? REVIEW_SYMBOLS;
  const window = input.window ?? reviewWindow(input.now);
  const plan = validateAcquisition({ symbols, start: window.start, end: window.end });
  if (!plan.ok) {
    return { state: "error", mode: "live", message: plan.message };
  }
  const records: SourceRecord[] = [];
  const completeAssets: string[] = [];
  const resolvedAssets: { symbol: string; id: number }[] = [];
  const withheldAssets: Record<string, string> = {};

  let pagesRead = 0;
  let unresolvedRecords = 0;
  let reportedAppliedStart: string | null = null;
  let reportedAppliedEnd: string | null = null;
  let reportedApplied = false;
  let appliedDiverged = false;

  const noteApplied = (start: string | null, end: string | null) => {
    if (!reportedApplied) {
      reportedApplied = true;
      reportedAppliedStart = start;
      reportedAppliedEnd = end;
      return;
    }
    if (reportedAppliedStart !== start || reportedAppliedEnd !== end) appliedDiverged = true;
  };

  let rateLimited = false;
  for (const symbol of symbols) {
    if (rateLimited) {
      withheldAssets[symbol] = "Centaur rate-limited this review before the asset could be read.";
      continue;
    }
    const directory = await callBounded(input.transport, sleep, "/assets", {
      assetRefs: symbol,
      limit: "5",
    });

    rateLimited = directory.kind === "provider" && Boolean(directory.rateLimited);
    const resolved = resolveOne(symbol, directory);
    if (resolved.stop === "unavailable") {
      return {
        state: "unavailable",
        mode: "live",
        message: resolved.message ?? "Centaur refused the read.",
      };
    }
    if (resolved.stop === "provider") {
      const reason =
        directory.kind === "provider" ? directory.reason : "The directory read failed.";
      withheldAssets[symbol] = `${symbol} could not be resolved. ${reason}`;
      continue;
    }
    if (!resolved.asset) {
      withheldAssets[symbol] = resolved.withheld ?? `${symbol} was not resolved.`;
      continue;
    }
    resolvedAssets.push({ symbol: resolved.asset.symbol, id: resolved.asset.id });

    const pages: unknown[] = [];
    let hasMore = false;
    let appliedStart: string | null = null;
    let appliedEnd: string | null = null;
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    let failed = false;
    let failureReason = "";
    let pageIssue: string | null = null;

    for (let page = 0; page < MAX_FEED_PAGES; page += 1) {
      if (cursor && seenCursors.has(cursor)) {
        failed = true;
        failureReason = `${symbol} feed returned a repeated cursor. Coverage is partial.`;
        break;
      }
      if (cursor) seenCursors.add(cursor);
      const query: Record<string, string> = {
        assetIds: String(resolved.asset.id),
        startTime: window.start,
        endTime: window.end,
        kinds: "trade",
        limit: String(FEED_PAGE_LIMIT),
      };
      if (cursor) query.cursor = cursor;
      const feed = await callBounded(input.transport, sleep, "/feed", query);
      if (feed.kind === "unavailable") {
        return {
          state: "unavailable",
          mode: "live",
          message: feed.reason,
        };
      }
      if (feed.kind !== "ok") {
        rateLimited = feed.kind === "provider" && Boolean(feed.rateLimited);
        failed = true;
        const detail = feed.kind === "provider" ? feed.reason : "The feed request was rejected.";
        failureReason =
          page === 0
            ? `${symbol}: ${detail} No rows from that asset are scored.`
            : `${symbol}: ${detail} Coverage is partial.`;
        break;
      }

      if (feed.results.length > FEED_PAGE_LIMIT) {
        failed = true;
        failureReason = "The feed exceeded the page limit.";
        break;
      }
      pages.push(...feed.results);
      pagesRead += 1;
      const bounds = appliedBounds(feed.meta);
      appliedStart = bounds.start;
      appliedEnd = bounds.end;
      hasMore = feed.meta.hasMore === true;
      const next =
        typeof feed.meta.nextCursor === "string" && feed.meta.nextCursor
          ? feed.meta.nextCursor
          : null;
      noteApplied(bounds.start, bounds.end);
      const range = assessFeedRetrieval({
        requestedStart: window.start,
        requestedEnd: window.end,
        appliedStart,
        appliedEnd,
        hasMore: false,
        unclassifiable: 0,
      });
      if (!range.complete) pageIssue ??= range.reason;
      if (typeof feed.meta.hasMore !== "boolean") {
        failed = true;
        failureReason = "Pagination status is missing. Coverage is partial.";
        break;
      }
      if (!hasMore) {
        cursor = null;
        break;
      }
      if (!next || next.length > 2048 || seenCursors.has(next) || next === cursor) {
        failed = true;
        failureReason = next
          ? `${symbol} feed returned a repeated cursor. Coverage is partial.`
          : `${symbol} feed reported more pages but no cursor. Coverage is partial.`;
        break;
      }
      cursor = next;
      if (page === MAX_FEED_PAGES - 1) break;
    }

    const normalized = normalizeTradeFeed({
      assetId: resolved.asset.id,
      assetSymbol: resolved.asset.symbol,
      groups: pages,
    });
    unresolvedRecords += normalized.unclassifiable;
    const stillMore = hasMore && !failed;
    const retrieval = assessFeedRetrieval({
      requestedStart: window.start,
      requestedEnd: window.end,
      appliedStart,
      appliedEnd,
      hasMore: stillMore || failed,
      unclassifiable: normalized.unclassifiable,
    });
    const workbenchSymbol = resolved.asset.symbol;
    if (!retrieval.complete || failed || pageIssue) {
      withheldAssets[workbenchSymbol] =
        failureReason ||
        pageIssue ||
        retrieval.reason ||
        `${workbenchSymbol} coverage is partial. A definitive count is withheld.`;
      records.push(...normalized.records);
      continue;
    }
    completeAssets.push(workbenchSymbol);
    records.push(...normalized.records);
  }

  if (completeAssets.length === 0 && records.length === 0) {
    const detail = symbols
      .map((symbol) => withheldAssets[symbol])
      .filter((line): line is string => Boolean(line))
      .join(" ");
    return {
      state: "error",
      mode: "live",
      message: detail
        ? `No Centaur asset completed a bounded feed read. ${detail}`
        : "No Centaur asset completed a bounded feed read.",
    };
  }

  const coverage: CoverageDeclaration = {
    mode: "centaur",
    assets: completeAssets,
    directions: ["long", "short"],
    windowStart: window.start,
    windowEnd: window.end,
    statement: `Bounded Centaur feed review from ${window.start} to ${window.end}. Complete assets: ${completeAssets.join(", ") || "none"}. Source text is not stored. This is the requested feed, not the whole market.`,
    withheldAssets,
    resolvedAssets,
    retrieval: {
      retrievedAt: new Date().toISOString(),
      requestedStart: window.start,
      requestedEnd: window.end,
      appliedStart: appliedDiverged ? null : reportedAppliedStart,
      appliedEnd: appliedDiverged ? null : reportedAppliedEnd,
      pagesRead,
      usableRecords: records.filter((record) => record.classification !== "unresolved").length,
      unresolvedRecords,
      note: `${
        completeAssets.length === symbols.length
          ? "The requested feed pages finished. This is not complete knowledge of the market."
          : "One or more assets are partial. A partial count is a lower bound, not a conclusive absence."
      }${appliedDiverged ? " Applied bounds differed across pages or assets." : ""}`,
    },
  };

  return {
    state: "ready",
    mode: "live",
    records,
    coverage,
    provenance: {
      origin: "centaur",
      adapterId: "centaur-feed-v2",
      label: "Centaur feed",
      statement:
        "Derived from Centaur GET /assets and GET /feed using a server-side key. Source text, avatars, and source URLs are not retained. Publication time is writtenAt. timeOfEvent is not an eligibility clock. These rows are not brokerage executions.",
    },
  };
}
