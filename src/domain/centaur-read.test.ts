import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft, proposeCorrections } from "./analyze.ts";
import { normalizeTradeFeed } from "./centaur-contract.ts";
import {
  classifyCentaurResponse,
  draftFromCoverage,
  executeCentaurRead,
  reviewWindow,
  validateAcquisition,
  type CentaurTransport,
} from "./centaur-read.ts";
import type { CentaurHttpResult } from "./centaur-read.ts";

const NOW = new Date("2026-12-16T13:37:00.000Z");
const WINDOW = reviewWindow(NOW);

function envelope(results: unknown[], meta: Record<string, unknown>): CentaurHttpResult {
  return {
    status: 200,
    retryAfterSeconds: null,
    json: { success: true, data: { results, meta }, requestId: "req-test" },
  };
}

function assetRow(id: number, symbol: string) {
  return { id, name: symbol, symbol, slug: symbol.toLowerCase(), logoUrl: null, assetClass: "crypto" };
}

function trade(id: number, type: string, traderId: number, writtenAt: string, extra: Record<string, unknown> = {}) {
  return {
    id: `group-${id}`,
    writtenAt,
    source: { text: "DO_NOT_LEAK_SOURCE_TEXT", url: "https://example.invalid/post" },
    trader: { id: traderId, name: "DO_NOT_LEAK_NAME", slug: null, avatarUrl: "https://example.invalid/avatar" },
    events: [
      {
        id,
        type,
        assumed: false,
        retrospective: false,
        direction: "long",
        traderId,
        assetId: 10,
        timeOfEvent: "2026-12-16T08:00:00.000Z",
        asset: { id: 10, symbol: "BTC", name: "Bitcoin", slug: "btc", logoUrl: null },
        ...extra,
      },
    ],
    views: [],
  };
}

describe("live claim clock", () => {
  it("sets the cutoff 12 hours before the review end, using absolute instants", () => {
    const draft = draftFromCoverage(
      {
        mode: "centaur",
        assets: ["BTC"],
        directions: ["long", "short"],
        windowStart: "2026-12-14T06:00:00.000Z",
        windowEnd: "2026-12-16T06:00:00.000Z",
        statement: "sample",
      },
      "BTC",
    );
    assert.equal(draft.startIso, "2026-12-14T06:00:00.000Z");
    assert.equal(draft.reviewEndIso, "2026-12-16T06:00:00.000Z");
    assert.equal(draft.cutoffIso, "2026-12-15T18:00:00.000Z");
    assert.equal(draft.countRaw, "3");
  });
});

describe("centaur response classification", () => {
  it("accepts a success envelope and rejects a malformed one", () => {
    const ok = classifyCentaurResponse(200, { success: true, data: { results: [], meta: {} }, requestId: "abc" });
    assert.equal(ok.kind, "ok");
    const bad = classifyCentaurResponse(200, { success: true, data: {} });
    assert.equal(bad.kind, "provider");
  });

  it("maps auth failures to unavailable and ambiguity to invalid without choosing", () => {
    assert.equal(classifyCentaurResponse(401, { success: false, error: { code: "UNAUTHORIZED", message: "no" } }).kind, "unavailable");
    const invalid = classifyCentaurResponse(422, {
      success: false,
      error: { code: "AMBIGUOUS_IDENTIFIER", message: "ambiguous", details: { candidates: [{ id: 4, slug: "btc", assetClass: "crypto" }, { id: 9, slug: "btc-perp", assetClass: "crypto" }] } },
    });
    assert.equal(invalid.kind, "invalid");
    if (invalid.kind === "invalid") assert.equal(invalid.candidates.length, 2);
  });
});

describe("contract-shaped feed, not an observed response", () => {
  it("counts distinct qualifying traders, corrects either side, and excludes without double-counting", () => {
    const groups = [
      trade(1, "open", 101, "2026-12-16T12:00:00.000Z"),
      trade(2, "open", 101, "2026-12-16T12:10:00.000Z"),
      trade(3, "open", 303, "2026-12-16T12:06:00.000Z", { assumed: true }),
      trade(4, "open", 404, "2026-12-16T12:15:00.000Z"),
      trade(5, "increase", 404, "2026-12-16T12:20:00.000Z"),
      trade(6, "close", 404, "2026-12-16T12:21:00.000Z"),
      trade(7, "open", 505, "2026-12-16T12:40:00.000Z", { retrospective: true }),
      {
        ...trade(8, "open", 202, "2026-12-16T12:05:00.000Z"),
        events: [],
        views: [{ id: 80, direction: "long", traderId: 202, assetId: 10, asset: { id: 10, symbol: "BTC" } }],
      },
    ];
    const normalized = normalizeTradeFeed({ assetId: 10, assetSymbol: "BTC", groups });
    const packed = JSON.stringify(normalized.records);
    assert.equal(packed.includes("DO_NOT_LEAK"), false);
    assert.equal(packed.includes("example.invalid"), false);
    assert.equal(packed.includes("2026-12-16T08:00:00.000Z"), false);
    assert.equal(normalized.records.every((record) => record.fictional === false && record.sourceUrl === null), true);
    assert.equal(normalized.ignoredNonOpenings, 0);
    assert.equal(normalized.records.find((record) => record.id === "centaur-e-6")?.classification, "position_closure");
    assert.equal(normalized.records.find((record) => record.id === "centaur-e-5")?.classification, "position_increase");

    const coverage = {
      mode: "centaur" as const,
      assets: ["BTC"],
      directions: ["long" as const, "short" as const],
      windowStart: "2026-12-16T00:00:00.000Z",
      windowEnd: "2026-12-16T13:00:00.000Z",
      statement: "Contract-shaped sample. Not an observed Centaur response.",
    };
    const draft = {
      asset: "BTC",
      direction: "long" as const,
      start: "00:00",
      cutoff: "12:30",
      reviewEnd: "13:00",
      countRaw: "2",
      sessionDate: "2026-12-16",
    };
    const result = analyzeDraft({ draft, records: normalized.records, excludedIds: [], coverage });
    assert.equal(result.status, "supported");
    assert.deepEqual(result.qualifyingTraderIds, ["101", "404"]);
    assert.equal(result.earliestSupportedTime, "2026-12-16T12:15:00.000Z");
    assert.equal(result.evidence.find((item) => item.recordId === "centaur-e-7")?.withinCutoff, false);

    const withoutFirst = analyzeDraft({
      draft,
      records: normalized.records,
      excludedIds: ["centaur-e-1"],
      coverage,
    });
    assert.deepEqual(withoutFirst.qualifyingTraderIds, ["101", "404"]);
    assert.equal(withoutFirst.evidence.find((item) => item.recordId === "centaur-e-2")?.countsTowardDistinct, true);

    const kept = proposeCorrections(result);
    assert.equal(kept.keepTime.nextCount, 2);
    assert.equal(kept.keepCount.nextCutoff, "2026-12-16T12:15:00.000Z");

    const partial = analyzeDraft({
      draft,
      records: normalized.records,
      excludedIds: [],
      coverage: {
        ...coverage,
        assets: [],
        withheldAssets: { BTC: "Unread feed pages remain after the page budget. Coverage is partial." },
      },
    });
    assert.equal(partial.status, "incomplete_coverage");
    assert.equal(partial.countIsLowerBound, true);
    assert.equal(partial.observedDistinctCount, 2);
    assert.deepEqual(partial.qualifyingTraderIds, ["101", "404"]);
    assert.equal(partial.earliestSupportedTime, null);
    assert.equal(proposeCorrections(partial).keepCount.available, false);
    assert.equal(proposeCorrections(partial).keepTime.available, false);
  });
});

describe("bounded read orchestration", () => {
  it("does not call the transport when the credential is absent", async () => {
    let calls = 0;
    const transport: CentaurTransport = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: false, now: NOW, transport });
    assert.equal(calls, 0);
    assert.equal(snapshot.state, "unavailable");
    assert.equal("records" in snapshot, false);
  });

  it("stops on unauthorized and does not substitute rows", async () => {
    const transport: CentaurTransport = async (path) => {
      assert.equal(path, "/assets");
      return { status: 401, json: { success: false, error: { code: "UNAUTHORIZED", message: "hidden" } }, retryAfterSeconds: null };
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
    assert.equal(snapshot.state, "unavailable");
    assert.equal("records" in snapshot, false);
  });

  it("keeps an ambiguous symbol unresolved and analyses a completed one", async () => {
    const transport: CentaurTransport = async (path, query) => {
      if (path === "/assets" && query.assetRefs === "BTC") return envelope([assetRow(10, "BTC")], { hasMore: false, nextCursor: null, serverTime: WINDOW.end });
      if (path === "/assets" && query.assetRefs === "ETH") {
        return {
          status: 422,
          retryAfterSeconds: null,
          json: {
            success: false,
            error: { code: "AMBIGUOUS_IDENTIFIER", message: "ambiguous", details: { candidates: [{ id: 2, slug: "eth" }, { id: 3, slug: "eth-classic" }] } },
          },
        };
      }
      if (path === "/assets" && query.assetRefs === "SOL") return envelope([], { hasMore: false, nextCursor: null, serverTime: WINDOW.end });
      if (path === "/feed" && query.assetIds === "10") {
        assert.equal(query.kinds, "trade");
        assert.equal(query.startTime, WINDOW.start);
        assert.equal(query.endTime, WINDOW.end);
        assert.equal("assetRefs" in query, false);
        return envelope([trade(1, "open", 101, "2026-12-16T12:00:00.000Z")], {
          hasMore: false,
          nextCursor: null,
          appliedTimeRange: { startTime: WINDOW.start, endTime: WINDOW.end },
          serverTime: WINDOW.end,
          dataComputedAt: WINDOW.end,
        });
      }
      throw new Error(`unexpected ${path} ${JSON.stringify(query)}`);
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport });
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.equal(snapshot.provenance.origin, "centaur");
    assert.deepEqual(snapshot.coverage.assets, ["BTC"]);
    assert.match(snapshot.coverage.withheldAssets?.ETH ?? "", /No candidate was selected/);
    assert.match(snapshot.coverage.withheldAssets?.SOL ?? "", /Nothing was selected/);
    assert.equal(snapshot.records.length, 1);
    assert.equal(snapshot.records[0]?.fictional, false);
    const packed = JSON.stringify(snapshot);
    assert.equal(packed.includes("DO_NOT_LEAK"), false);
    assert.equal(packed.includes("x-api-key"), false);
  });

  it("marks unread pages as partial instead of a definitive empty or full count", async () => {
    const transport: CentaurTransport = async (path, query) => {
      if (path === "/assets") return envelope([assetRow(10, "BTC")], { hasMore: false, nextCursor: null, serverTime: WINDOW.end });
      if (!query.cursor) {
        return envelope([trade(1, "open", 101, "2026-12-16T12:00:00.000Z")], {
          hasMore: true,
          nextCursor: "cursor-2",
          appliedTimeRange: { startTime: WINDOW.start, endTime: WINDOW.end },
          serverTime: WINDOW.end,
          dataComputedAt: WINDOW.end,
        });
      }
      return envelope([trade(4, "open", 404, "2026-12-16T12:15:00.000Z")], {
        hasMore: true,
        nextCursor: "cursor-3",
        appliedTimeRange: { startTime: WINDOW.start, endTime: WINDOW.end },
        serverTime: WINDOW.end,
        dataComputedAt: WINDOW.end,
      });
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.deepEqual(snapshot.coverage.assets, []);
    assert.match(snapshot.coverage.withheldAssets?.BTC ?? "", /partial|Unread|budget/i);
    assert.equal(snapshot.records.length, 2);
  });
});

function appliedMeta(extra: Record<string, unknown> = {}) {
  return {
    hasMore: false,
    nextCursor: null,
    appliedTimeRange: { startTime: WINDOW.start, endTime: WINDOW.end },
    serverTime: WINDOW.end,
    ...extra,
  };
}

describe("acquisition validation, simulated", () => {
  it("rejects an unsupported symbol, an inverted interval, and a review longer than 48 hours without transport", async () => {
    let calls = 0;
    const transport: CentaurTransport = async () => {
      calls += 1;
      throw new Error("should not be called");
    };
    const rejected = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["DOGE"] });
    assert.equal(rejected.state, "error");
    assert.equal(calls, 0);
    assert.equal(validateAcquisition({ symbols: [], start: WINDOW.start, end: WINDOW.end }).ok, false);
    assert.equal(validateAcquisition({ symbols: ["BTC"], start: WINDOW.end, end: WINDOW.start }).ok, false);
    const tooLong = validateAcquisition({
      symbols: ["BTC"],
      start: "2026-12-14T00:00:00.000Z",
      end: "2026-12-16T00:00:01.000Z",
    });
    assert.equal(tooLong.ok, false);
    if (!tooLong.ok) assert.match(tooLong.message, /48 hours/);
  });
});

describe("pagination and failure policy, simulated responses", () => {
  it("stops when hasMore is false even if nextCursor is present", async () => {
    let feedCalls = 0;
    const transport: CentaurTransport = async (path) => {
      if (path === "/assets") return envelope([assetRow(1, "BTC")], { hasMore: false, nextCursor: null });
      feedCalls += 1;
      return envelope([], appliedMeta({ nextCursor: "not-a-continuation" }));
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
    assert.equal(feedCalls, 1);
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.deepEqual(snapshot.coverage.assets, ["BTC"]);
    assert.equal(snapshot.records.length, 0);
    assert.equal(snapshot.coverage.retrieval?.pagesRead, 1);
    assert.equal(snapshot.coverage.retrieval?.usableRecords, 0);
    assert.equal(snapshot.coverage.retrieval?.appliedStart, WINDOW.start);
    assert.deepEqual(snapshot.coverage.resolvedAssets, [{ symbol: "BTC", id: 1 }]);
  });

  it("sends a caller-supplied window and does not rewrite it", async () => {
    const custom = { start: "2026-12-16T00:00:00.000Z", end: "2026-12-16T06:00:00.000Z" };
    let feedStart = "";
    const transport: CentaurTransport = async (path, query) => {
      if (path === "/assets") return envelope([assetRow(10, "BTC")], { hasMore: false, nextCursor: null });
      feedStart = query.startTime ?? "";
      assert.equal(query.endTime, custom.end);
      return envelope([], appliedMeta({ appliedTimeRange: { startTime: custom.start, endTime: custom.end } }));
    };
    const snapshot = await executeCentaurRead({
      apiKeyPresent: true,
      now: NOW,
      transport,
      symbols: ["BTC"],
      window: custom,
    });
    assert.equal(feedStart, custom.start);
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.equal(snapshot.coverage.windowStart, custom.start);
    assert.deepEqual(snapshot.coverage.resolvedAssets, [{ symbol: "BTC", id: 10 }]);
  });

  it("stops on a repeated cursor and does not label the review complete", async () => {
    let feedCalls = 0;
    const transport: CentaurTransport = async (path, query) => {
      if (path === "/assets") return envelope([assetRow(10, "BTC")], { hasMore: false });
      feedCalls += 1;
      if (!query.cursor) {
        return envelope([trade(1, "open", 101, "2026-12-16T12:00:00.000Z")], appliedMeta({ hasMore: true, nextCursor: "page-2" }));
      }
      return envelope([trade(4, "open", 404, "2026-12-16T12:10:00.000Z")], appliedMeta({ hasMore: true, nextCursor: "page-2" }));
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
    assert.equal(feedCalls, 2);
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.deepEqual(snapshot.coverage.assets, []);
    assert.match(snapshot.coverage.withheldAssets?.BTC ?? "", /repeated cursor/);
    assert.match(snapshot.coverage.retrieval?.note ?? "", /partial|lower bound/);
  });

  it("withholds a definitive asset when the applied window is narrower than requested", async () => {
    const clamped = new Date(Date.parse(WINDOW.start) + 2 * 60 * 60 * 1000).toISOString();
    const transport: CentaurTransport = async (path) => {
      if (path === "/assets") return envelope([assetRow(10, "BTC")], { hasMore: false });
      return envelope([trade(1, "open", 101, "2026-12-16T12:00:00.000Z")], appliedMeta({
        appliedTimeRange: { startTime: clamped, endTime: WINDOW.end },
      }));
    };
    const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.deepEqual(snapshot.coverage.assets, []);
    assert.match(snapshot.coverage.withheldAssets?.BTC ?? "", /narrower|partial/);
    assert.equal(snapshot.coverage.retrieval?.appliedStart, clamped);
    assert.equal(snapshot.records.length, 1);
  });

  it("does not retry a long rate limit, a permission refusal, a bad envelope, a timeout, or an unexpected status", async () => {
    const cases: Array<{ status: number; failure?: "timeout" | "network"; retryAfterSeconds?: number; calls: number; state: string; pattern: RegExp }> = [
      { status: 429, retryAfterSeconds: 30, calls: 1, state: "error", pattern: /rate-limited/ },
      { status: 403, calls: 1, state: "unavailable", pattern: /permission/ },
      { status: 401, calls: 1, state: "unavailable", pattern: /credential/ },
      { status: 503, calls: 1, state: "error", pattern: /unexpected status/ },
      { status: 0, failure: "timeout", calls: 1, state: "error", pattern: /timed out/ },
      { status: 0, failure: "network", calls: 1, state: "error", pattern: /interrupted/ },
    ];
    for (const item of cases) {
      let calls = 0;
      const transport: CentaurTransport = async () => {
        calls += 1;
        return {
          status: item.status,
          json: item.status === 200 ? { success: true } : { success: false, error: { code: "SIMULATED", message: "hidden body" } },
          retryAfterSeconds: item.retryAfterSeconds ?? null,
          failure: item.failure ?? null,
        };
      };
      const snapshot = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport, symbols: ["BTC"] });
      assert.equal(calls, item.calls, `status ${item.status}`);
      assert.equal(snapshot.state, item.state, `status ${item.status}`);
      assert.match("message" in snapshot ? snapshot.message : "", item.pattern);
      assert.equal(JSON.stringify(snapshot).includes("hidden body"), false);
    }

    let badCalls = 0;
    const bad: CentaurTransport = async () => {
      badCalls += 1;
      return { status: 200, json: { success: true, data: {} }, retryAfterSeconds: null };
    };
    const malformed = await executeCentaurRead({ apiKeyPresent: true, now: NOW, transport: bad, symbols: ["BTC"] });
    assert.equal(badCalls, 1);
    assert.equal(malformed.state, "error");
    if (malformed.state === "error") assert.match(malformed.message, /did not match|failed/);
  });

  it("retries once when Retry-After is within two seconds", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const transport: CentaurTransport = async (path) => {
      calls += 1;
      if (path === "/assets" && calls === 1) {
        return { status: 429, json: { success: false, error: { code: "RATE_LIMITED" } }, retryAfterSeconds: 1 };
      }
      if (path === "/assets") return envelope([assetRow(1, "BTC")], { hasMore: false });
      return envelope([], appliedMeta());
    };
    const snapshot = await executeCentaurRead({
      apiKeyPresent: true,
      now: NOW,
      transport,
      symbols: ["BTC"],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.deepEqual(sleeps, [1000]);
    assert.equal(calls, 3);
    assert.equal(snapshot.state, "ready");
  });
});

describe("source-group identity, simulated groups", () => {
  it("excludes a group without dropping the same trader from another group", () => {
    const opening = trade(1, "open", 101, "2026-12-16T12:00:00.000Z");
    opening.events.push({
      id: 2,
      type: "open",
      assumed: false,
      retrospective: false,
      direction: "long",
      traderId: 101,
      assetId: 10,
      timeOfEvent: "2026-12-16T08:00:00.000Z",
      asset: { id: 10, symbol: "BTC", name: "Bitcoin", slug: "btc", logoUrl: null },
    });
    const later = trade(3, "open", 101, "2026-12-16T12:20:00.000Z");
    const normalized = normalizeTradeFeed({ assetId: 10, assetSymbol: "BTC", groups: [opening, later] });
    assert.equal(normalized.records.filter((record) => record.sourceGroupId === "group-1").length, 2);
    assert.equal(normalized.records.find((record) => record.id === "centaur-e-1")?.sourceGroupId, "group-1");
    assert.notEqual("centaur-e-1", "group-1");

    const coverage = {
      mode: "centaur" as const,
      assets: ["BTC"],
      directions: ["long" as const, "short" as const],
      windowStart: "2026-12-16T00:00:00.000Z",
      windowEnd: "2026-12-16T13:00:00.000Z",
      statement: "Simulated groups. Not an observed Centaur response.",
    };
    const draft = {
      asset: "BTC",
      direction: "long" as const,
      start: "00:00",
      cutoff: "12:30",
      reviewEnd: "13:00",
      countRaw: "1",
      sessionDate: "2026-12-16",
    };
    const grouped = analyzeDraft({ draft, records: normalized.records, excludedIds: ["group-1"], coverage });
    assert.equal(grouped.evidence.filter((item) => item.sourceGroupId === "group-1" && item.excluded).length, 2);
    assert.equal(grouped.evidence.find((item) => item.recordId === "centaur-e-3")?.countsTowardDistinct, true);
    assert.deepEqual(grouped.qualifyingTraderIds, ["101"]);

    const oneEvent = analyzeDraft({ draft, records: normalized.records, excludedIds: ["centaur-e-1"], coverage });
    assert.equal(oneEvent.evidence.find((item) => item.recordId === "centaur-e-2")?.excluded, false);
    assert.equal(oneEvent.observedDistinctCount, 1);
  });
});

describe("publication coverage guardrails", () => {
  for (const gap of ["clamped first page", "missing pagination", "empty group", "unqualified timestamp"]) {
    it("withholds support on " + gap, async () => {
      const transport: CentaurTransport = async (path, query) => {
        if (path === "/assets") return envelope([assetRow(10,"BTC")], {hasMore:false});
        const row = trade(1,"open",101,"2026-12-16T12:00:00.000Z");
        if (gap === "clamped first page" && !query.cursor) return envelope([row],appliedMeta({
          hasMore:true, nextCursor:"last", appliedTimeRange:{startTime:new Date(Date.parse(WINDOW.start)+1).toISOString(),endTime:WINDOW.end}
        }));
        if (gap === "missing pagination") return envelope([row],appliedMeta({hasMore:undefined}));
        if (gap === "empty group") return envelope([row,{...row,id:"empty",events:[]}],appliedMeta());
        if (gap === "unqualified timestamp") return envelope([row,{...row,writtenAt:"2026-12-16"}],appliedMeta());
        return envelope([row],appliedMeta());
      };
      const out = await executeCentaurRead({apiKeyPresent:true,now:NOW,transport,symbols:["BTC"]});
      assert.equal(out.state,"ready");
      if (out.state !== "ready") return;
      assert.deepEqual(out.coverage.assets,[]);
      const result = analyzeDraft({draft:{...draftFromCoverage(out.coverage,"BTC"),countRaw:"1",cutoffIso:WINDOW.end},coverage:out.coverage,records:out.records,excludedIds:[]});
      assert.equal(result.status,"incomplete_coverage");
      assert.equal(result.observedDistinctCount,1);
      assert.equal(result.earliestSupportedTime,null);
      assert.equal(proposeCorrections(result).keepCount.available,false);
    });
  }
  it("stops the entire plan when rate limited",async()=>{
    let calls = 0;
    const out = await executeCentaurRead({apiKeyPresent:true,now:NOW,transport:async()=>{
      calls++;
      return {status:429, json:null,retryAfterSeconds:20};
    }});
    assert.equal(out.state,"error");
    assert.equal(calls,1);
  });
  it("rejects timezone-free and impossible dates",()=>{
    for(const start of ["2026-12-15","2026-02-30T00:00:00Z","2026-12-15T20:00:00"]) {
      assert.equal(validateAcquisition({symbols:["BTC"],start,end:WINDOW.end}).ok,false);
    }
  });
});

it("does not select an asset without the directory pagination flag", async () => {
  let calls = 0;
  const result = await executeCentaurRead({
    apiKeyPresent: true, now: NOW, symbols: ["BTC"],
    transport: async () => {
      calls++;
      return envelope([assetRow(10, "BTC")], {});
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.state, "error");
});
