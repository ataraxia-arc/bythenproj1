import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft, draftWithCutoff, proposeCorrections } from "./analyze.ts";
import { normalizeTradeFeed } from "./centaur-contract.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "./fixture.ts";
import { liveAdapter } from "./providers.ts";
import type { AnalysisResult, ClaimDraft, CoverageDeclaration, EventClassification, SourceRecord } from "./types.ts";

function at(hm: string, seconds = "00"): string {
  return `2026-01-15T${hm}:${seconds}.000Z`;
}

function rec(
  overrides: Partial<SourceRecord> & Pick<SourceRecord, "id" | "traderId" | "publicationTime">,
): SourceRecord {
  return {
    asset: "BTC",
    direction: "long",
    classification: "explicit_opening",
    reportedEventTime: null,
    fictional: true,
    sourceUrl: null,
    limitations: ["Adversarial fixture. Not a Centaur response."],
    ...overrides,
  };
}

function run(
  records: readonly SourceRecord[],
  patch: Partial<ClaimDraft> = {},
  excludedIds: readonly string[] = [],
  coverage: CoverageDeclaration = FIXTURE_COVERAGE,
) {
  return analyzeDraft({
    draft: { ...INITIAL_DRAFT, ...patch },
    records,
    excludedIds,
    coverage,
  });
}

function fingerprint(result: AnalysisResult): string {
  return JSON.stringify({
    status: result.status,
    observed: result.observedDistinctCount,
    earliest: result.earliestSupportedTime,
    traders: result.qualifyingTraderIds,
    threshold: result.explanation.thresholdRecordId,
    tie: result.explanation.thresholdExceededByTie,
    bound: result.countIsLowerBound,
  });
}

function notEarlier(before: string | null, after: string | null): boolean {
  if (before === null) return after === null;
  if (after === null) return true;
  return Date.parse(after) >= Date.parse(before);
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("canonical fixture still holds", () => {
  it("keeps the Phase 0 result and names the publication that reaches three traders", () => {
    const result = run(FIXTURE_RECORDS);
    assert.equal(result.status, "insufficient");
    assert.equal(result.observedDistinctCount, 2);
    assert.deepEqual(result.qualifyingTraderIds, ["A", "D"]);
    assert.equal(result.earliestSupportedTime, at("09:07"));
    assert.equal(result.explanation.thresholdRecordId, "rec-e-0907");
    assert.equal(result.explanation.tradersSharingThresholdTime, 1);
    assert.equal(result.explanation.thresholdExceededByTie, false);
    assert.equal(fingerprint(run([...FIXTURE_RECORDS].reverse())), fingerprint(result));
  });
});

describe("adversarial eligibility", () => {
  it("counts a publication exactly at the cutoff and rejects the next millisecond", () => {
    const records = [rec({ id: "edge", traderId: "A", publicationTime: "2026-01-15T09:00:00.000Z" })];
    const onCutoff = run(records, {
      startIso: at("08:00"),
      cutoffIso: "2026-01-15T09:00:00.000Z",
      reviewEndIso: at("09:15"),
      countRaw: "1",
    });
    assert.equal(onCutoff.observedDistinctCount, 1);
    assert.equal(onCutoff.status, "supported");

    const justAfter = run(
      [rec({ id: "after", traderId: "A", publicationTime: "2026-01-15T09:00:00.001Z" })],
      {
        startIso: at("08:00"),
        cutoffIso: "2026-01-15T09:00:00.000Z",
        reviewEndIso: at("09:15"),
        countRaw: "1",
      },
    );
    assert.equal(justAfter.observedDistinctCount, 0);
    assert.equal(justAfter.status, "no_qualifying_records");
    assert.equal(justAfter.earliestSupportedTime, "2026-01-15T09:00:00.001Z");
  });

  it("treats an offset timestamp as the same UTC instant", () => {
    const result = run([rec({ id: "offset", traderId: "A", publicationTime: "2026-01-15T10:00:00+01:00" })], {
      cutoff: "09:00",
      countRaw: "1",
    });
    assert.equal(result.observedDistinctCount, 1);
    assert.equal(result.status, "supported");
    const before = run([rec({ id: "offset", traderId: "A", publicationTime: "2026-01-15T10:00:00+01:00" })], {
      cutoff: "08:59",
      countRaw: "1",
    });
    assert.equal(before.observedDistinctCount, 0);
  });

  it("includes a publication exactly at the review start", () => {
    const result = run([rec({ id: "start", traderId: "A", publicationTime: at("08:00") })], { countRaw: "1", cutoff: "08:00" });
    assert.equal(result.observedDistinctCount, 1);
  });

  it("does not let a later retrospective disclosure support an earlier cutoff", () => {
    const records = [
      rec({
        id: "retro",
        traderId: "E",
        publicationTime: at("09:10"),
        reportedEventTime: at("08:10"),
        classification: "retrospective_explicit_opening",
      }),
    ];
    assert.equal(run(records, { cutoff: "09:00", countRaw: "1" }).observedDistinctCount, 0);
    assert.equal(run(records, { cutoff: "09:10", countRaw: "1" }).observedDistinctCount, 1);
  });

  it("rejects inferred openings, increases, reductions, closures, opinions, the wrong asset, and the opposite direction", () => {
    const classes: EventClassification[] = [
      "inferred_opening",
      "position_increase",
      "position_reduction",
      "position_closure",
      "directional_opinion",
    ];
    for (const classification of classes) {
      const result = run(
        [rec({ id: classification, traderId: "Z", publicationTime: at("08:30"), classification })],
        { countRaw: "1" },
      );
      assert.equal(result.observedDistinctCount, 0, classification);
      assert.equal(result.evidence[0]?.countsTowardDistinct, false);
    }
    const wrong = run(
      [
        rec({ id: "eth", traderId: "Z", publicationTime: at("08:30"), asset: "ETH" }),
        rec({ id: "short", traderId: "Y", publicationTime: at("08:30"), direction: "short" }),
      ],
      { countRaw: "1" },
    );
    assert.equal(wrong.observedDistinctCount, 0);
  });

  it("counts a short claim only from short openings when shorts are covered", () => {
    const coverage: CoverageDeclaration = { ...FIXTURE_COVERAGE, directions: ["long", "short"] };
    const records = [
      rec({ id: "long", traderId: "L", publicationTime: at("08:10"), direction: "long" }),
      rec({ id: "short", traderId: "S", publicationTime: at("08:20"), direction: "short" }),
    ];
    const result = run(records, { direction: "short", countRaw: "1" }, [], coverage);
    assert.deepEqual(result.qualifyingTraderIds, ["S"]);
    assert.equal(result.status, "supported");
  });

  it("does not count an unknown trader, a missing classification, or an invalid timestamp", () => {
    const result = run(
      [
        rec({ id: "blank", traderId: "  ", publicationTime: at("08:20") }),
        rec({ id: "sentinel", traderId: "unknown", publicationTime: at("08:21") }),
        rec({ id: "bad-time", traderId: "T", publicationTime: "not-a-timestamp" }),
        rec({
          id: "mystery",
          traderId: "M",
          publicationTime: at("08:22"),
          classification: "not-a-class" as EventClassification,
        }),
      ],
      { countRaw: "1" },
    );
    assert.equal(result.observedDistinctCount, 0);
    assert.equal(result.status, "no_qualifying_records");
    const byId = new Map(result.evidence.map((item) => [item.recordId, item]));
    assert.equal(byId.get("sentinel")?.flags.some((flag) => flag.id === "unresolved_trader"), true);
    assert.equal(byId.get("bad-time")?.flags.some((flag) => flag.id === "invalid_timestamp"), true);
    assert.equal(byId.get("mystery")?.countsTowardDistinct, false);
  });

  it("collapses exact duplicate rows and refuses conflicting rows that share a source id", () => {
    const clean = rec({ id: "same", traderId: "A", publicationTime: at("08:30") });
    const duplicated = run([clean, { ...clean }], { countRaw: "1" });
    assert.equal(duplicated.observedDistinctCount, 1);
    assert.equal(duplicated.evidence.filter((item) => item.recordId === "same").length, 1);

    const conflict = run(
      [clean, rec({ id: "same", traderId: "B", publicationTime: at("08:31") })],
      { countRaw: "1" },
    );
    assert.equal(conflict.observedDistinctCount, 0);
    assert.equal(conflict.evidence[0]?.classification, "unresolved");
    assert.equal(conflict.evidence[0]?.countsTowardDistinct, false);
  });

  it("keeps a trader when another qualifying report remains, and drops the trader when none remain", () => {
    const records = [
      rec({ id: "a1", traderId: "A", publicationTime: at("08:30") }),
      rec({ id: "a2", traderId: "A", publicationTime: at("08:40"), classification: "second_qualifying_report" }),
      rec({ id: "a3", traderId: "A", publicationTime: at("08:45"), classification: "position_increase" }),
    ];
    assert.deepEqual(run(records, { countRaw: "1" }, ["a1"]).qualifyingTraderIds, ["A"]);
    assert.equal(run(records, { countRaw: "1" }, ["a1"]).evidence.find((item) => item.recordId === "a2")?.countsTowardDistinct, true);
    const gone = run(records, { countRaw: "1" }, ["a1", "a2"]);
    assert.deepEqual(gone.qualifyingTraderIds, []);
    assert.equal(gone.evidence.find((item) => item.recordId === "a3")?.countsTowardDistinct, false);
  });

  it("moves the threshold later when the decisive report is excluded, and restores it", () => {
    const records = [
      rec({ id: "a", traderId: "A", publicationTime: at("08:10") }),
      rec({ id: "b", traderId: "B", publicationTime: at("08:20") }),
      rec({ id: "c", traderId: "C", publicationTime: at("08:30") }),
    ];
    const initial = run(records, { countRaw: "2", cutoff: "08:20" });
    assert.equal(initial.explanation.thresholdRecordId, "b");
    assert.equal(initial.observedDistinctCount, 2);
    const excluded = run(records, { countRaw: "2", cutoff: "08:20" }, ["b"]);
    assert.equal(excluded.earliestSupportedTime, at("08:30"));
    assert.equal(excluded.observedDistinctCount, 1);
    assert.ok(notEarlier(initial.earliestSupportedTime, excluded.earliestSupportedTime));
    assert.equal(fingerprint(run(records, { countRaw: "2", cutoff: "08:20" }, [])), fingerprint(initial));
  });

  it("does not pretend a tied threshold is exactly K traders", () => {
    const records = [
      rec({ id: "a", traderId: "A", publicationTime: at("08:10") }),
      rec({ id: "b", traderId: "B", publicationTime: at("08:20") }),
      rec({ id: "c", traderId: "C", publicationTime: at("08:20") }),
    ];
    const result = run(records, { countRaw: "2", cutoff: "08:20" });
    assert.equal(result.observedDistinctCount, 3);
    assert.equal(result.explanation.thresholdExceededByTie, true);
    assert.equal(result.explanation.tradersSharingThresholdTime, 2);
    const proposal = proposeCorrections(result);
    assert.equal(proposal.keepTime.nextCount, 3);
    assert.equal(proposal.keepCount.nextCutoff, at("08:20"));
    assert.match(proposal.keepCount.message, /at least 2/);
    const corrected = run(records, { ...draftWithCutoff({ ...INITIAL_DRAFT, countRaw: "2" }, at("08:20")), countRaw: "2" });
    assert.equal(corrected.requestedCount, 2);
    assert.equal(corrected.observedDistinctCount, 3);
    assert.equal(corrected.status, "supported");
  });

  it("preserves a sub-minute threshold instead of truncating it off the clock", () => {
    const records = [
      rec({ id: "a", traderId: "A", publicationTime: at("08:32", "00") }),
      rec({ id: "b", traderId: "B", publicationTime: at("08:40", "30") }),
    ];
    const initial = run(records, { countRaw: "2", cutoff: "09:00" });
    assert.equal(initial.earliestSupportedTime, at("08:40", "30"));
    const correctedDraft = draftWithCutoff(INITIAL_DRAFT, initial.earliestSupportedTime ?? "");
    assert.equal(correctedDraft.cutoffIso, at("08:40", "30"));
    assert.equal(correctedDraft.startIso, at("08:00"));
    const corrected = run(records, { ...correctedDraft, countRaw: "2" });
    assert.equal(corrected.status, "supported");
    assert.equal(corrected.observedDistinctCount, 2);
    const again = draftWithCutoff(correctedDraft, corrected.earliestSupportedTime ?? "");
    assert.equal(again.cutoffIso, correctedDraft.cutoffIso);

    const truncated = run(records, { countRaw: "2", cutoff: "08:40" });
    assert.equal(truncated.observedDistinctCount, 1);
    assert.equal(truncated.status, "insufficient");
  });

  it("keeps a minute-aligned fixture correction on the HH:MM clock", () => {
    const corrected = draftWithCutoff(INITIAL_DRAFT, at("09:07"));
    assert.equal(corrected.cutoff, "09:07");
    assert.equal(corrected.cutoffIso, undefined);
    assert.equal(corrected.startIso, undefined);
  });
});

describe("coverage and claim guards", () => {
  it("treats an empty complete review as no qualifying records, not as missing coverage", () => {
    const result = run([], { countRaw: "1", cutoff: "09:00" });
    assert.equal(result.status, "no_qualifying_records");
    assert.equal(result.observedDistinctCount, 0);
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(proposeCorrections(result).keepTime.available, false);
  });

  it("treats an empty partial review as a lower bound, not as a negative finding", () => {
    const coverage: CoverageDeclaration = {
      mode: "centaur",
      assets: [],
      directions: ["long"],
      windowStart: at("08:00"),
      windowEnd: at("09:15"),
      statement: "Partial. Not an observed response.",
      withheldAssets: { BTC: "Unread pages remain." },
    };
    const result = run([], { countRaw: "1" }, [], coverage);
    assert.equal(result.status, "incomplete_coverage");
    assert.equal(result.countIsLowerBound, true);
    assert.equal(result.observedDistinctCount, 0);
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(result.explanation.thresholdRecordId, null);
    assert.match(result.earliestWithheldReason ?? "", /not a conclusive negative/);
    assert.equal(proposeCorrections(result).keepCount.available, false);
    assert.equal(proposeCorrections(result).keepTime.available, false);
  });

  it("withholds the earliest time even when in-hand rows already reach the threshold", () => {
    const coverage: CoverageDeclaration = {
      mode: "centaur",
      assets: [],
      directions: ["long"],
      windowStart: at("08:00"),
      windowEnd: at("09:15"),
      statement: "Partial pagination. Not an observed response.",
      withheldAssets: { BTC: "Unread feed pages remain after the page budget." },
    };
    const records = [
      rec({ id: "a", traderId: "A", publicationTime: at("08:10"), fictional: false }),
      rec({ id: "b", traderId: "B", publicationTime: at("08:20"), fictional: false }),
    ];
    const result = run(records, { countRaw: "2" }, [], coverage);
    assert.equal(result.status, "incomplete_coverage");
    assert.equal(result.observedDistinctCount, 2);
    assert.equal(result.countIsLowerBound, true);
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(result.explanation.thresholdPublicationTime, null);
    assert.match(result.explanation.scope, /currently reviewed Centaur records/);
  });

  it("rejects a non-positive threshold and impossible bounds", () => {
    for (const countRaw of ["0", "-2", "1.5", "abc", ""]) {
      assert.equal(run(FIXTURE_RECORDS, { countRaw }).status, "invalid_claim", countRaw);
    }
    assert.equal(run([], { start: "09:30", cutoff: "09:00", reviewEnd: "09:40" }).status, "invalid_claim");
    assert.equal(run([], { reviewEnd: "08:30" }).status, "invalid_claim");
  });

  it("withholds a correction when the threshold is above the distinct traders in a complete review", () => {
    const records = [rec({ id: "a", traderId: "A", publicationTime: at("08:10") })];
    const result = run(records, { countRaw: "4" });
    assert.equal(result.status, "insufficient");
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(result.unreachableThreshold, true);
    assert.equal(proposeCorrections(result).keepCount.available, false);
    assert.equal(proposeCorrections(result).keepTime.nextCount, 1);
  });
});

describe("provider boundary", () => {
  it("does not turn an unavailable live load into fixture rows", async () => {
    const snapshot = await liveAdapter.load();
    assert.equal(snapshot.state, "unavailable");
    assert.equal("records" in snapshot, false);
    assert.equal(JSON.stringify(snapshot).includes("rec-a-0832"), false);
    assert.equal(JSON.stringify(snapshot).includes("Trader A"), false);
  });
});

describe("feed identity", () => {
  function group(eventId: number, traderId: number, writtenAt: string, eventTrader = traderId) {
    return {
      id: `group-${eventId}-${traderId}`,
      writtenAt,
      trader: { id: traderId },
      events: [
        {
          id: eventId,
          type: "open",
          assumed: false,
          retrospective: false,
          direction: "long",
          traderId: eventTrader,
          assetId: 10,
        },
      ],
      views: [],
    };
  }

  it("ignores an exact overlapping event and does not count a conflicting repeat", () => {
    const exact = normalizeTradeFeed({
      assetId: 10,
      assetSymbol: "BTC",
      groups: [group(7, 101, at("08:30")), group(7, 101, at("08:30"))],
    });
    assert.equal(exact.unclassifiable, 0);
    assert.equal(exact.records.length, 1);
    assert.equal(exact.records[0]?.classification, "explicit_opening");

    const conflict = normalizeTradeFeed({
      assetId: 10,
      assetSymbol: "BTC",
      groups: [group(7, 101, at("08:30")), group(7, 202, at("08:31"))],
    });
    assert.ok(conflict.unclassifiable >= 1);
    assert.equal(conflict.records.length, 1);
    assert.equal(conflict.records[0]?.classification, "unresolved");
  });

  it("does not trust an event trader id that disagrees with the group trader id", () => {
    const normalized = normalizeTradeFeed({
      assetId: 10,
      assetSymbol: "BTC",
      groups: [group(8, 101, at("08:30"), 404)],
    });
    assert.ok(normalized.unclassifiable >= 1);
    assert.equal(normalized.records[0]?.classification, "unresolved");
    const result = run(normalized.records, { countRaw: "1" });
    assert.equal(result.observedDistinctCount, 0);
  });
});

describe("mathematical invariants", () => {
  const classes: EventClassification[] = [
    "explicit_opening",
    "second_qualifying_report",
    "directional_opinion",
    "inferred_opening",
    "position_increase",
    "position_reduction",
    "position_closure",
    "retrospective_explicit_opening",
  ];

  function generated(seed: number): SourceRecord[] {
    const rand = mulberry32(seed);
    const count = 1 + Math.floor(rand() * 8);
    const rows: SourceRecord[] = [];
    for (let index = 0; index < count; index += 1) {
      const offset = Math.floor(rand() * 70);
      const published = new Date(Date.parse(at("08:00")) + offset * 60_000).toISOString();
      rows.push(
        rec({
          id: `g-${seed}-${index}`,
          traderId: String.fromCharCode(65 + Math.floor(rand() * 5)),
          publicationTime: published,
          classification: classes[Math.floor(rand() * classes.length)] ?? "explicit_opening",
          direction: rand() > 0.8 ? "short" : "long",
          asset: rand() > 0.85 ? "ETH" : "BTC",
        }),
      );
    }
    return rows;
  }

  function shuffle(rows: readonly SourceRecord[], seed: number): SourceRecord[] {
    const copy = [...rows];
    const rand = mulberry32(seed + 50_000);
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(rand() * (index + 1));
      const current = copy[index];
      const other = copy[swap];
      if (!current || !other) continue;
      copy[index] = other;
      copy[swap] = current;
    }
    return copy;
  }

  it("holds on deterministic generated reviews", () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const rows = generated(seed);
      const base = run(rows, { countRaw: "2", cutoff: "09:00" });
      assert.equal(fingerprint(run(shuffle(rows, seed), { countRaw: "2", cutoff: "09:00" })), fingerprint(base), `reorder ${seed}`);

      const first = rows[0];
      if (first) {
        const duplicated = run([...rows, { ...first, id: `${first.id}-dup` }], { countRaw: "2", cutoff: "09:00" });
        assert.equal(duplicated.observedDistinctCount, base.observedDistinctCount, `duplicate ${seed}`);
      }

      const earlier = run(rows, { countRaw: "2", cutoff: "08:30" });
      const later = run(rows, { countRaw: "2", cutoff: "09:10" });
      assert.ok((later.observedDistinctCount ?? 0) >= (earlier.observedDistinctCount ?? 0), `cutoff ${seed}`);

      const low = run(rows, { countRaw: "1", cutoff: "09:00" });
      const high = run(rows, { countRaw: "3", cutoff: "09:00" });
      assert.ok(notEarlier(low.earliestSupportedTime, high.earliestSupportedTime), `threshold ${seed}`);

      const victim = base.qualifyingRecordIds[0];
      if (victim) {
        const excluded = run(rows, { countRaw: "2", cutoff: "09:00" }, [victim]);
        assert.ok((excluded.observedDistinctCount ?? 0) <= (base.observedDistinctCount ?? 0), `exclude ${seed}`);
        assert.ok(notEarlier(base.earliestSupportedTime, excluded.earliestSupportedTime), `earliest ${seed}`);
        assert.equal(fingerprint(run(rows, { countRaw: "2", cutoff: "09:00" }, [])), fingerprint(base), `restore ${seed}`);
      }

      const noise = rec({
        id: `noise-${seed}`,
        traderId: "ZZ",
        publicationTime: at("08:05"),
        classification: "directional_opinion",
      });
      const withNoise = run([...rows, noise], { countRaw: "2", cutoff: "09:00" });
      assert.equal(withNoise.observedDistinctCount, base.observedDistinctCount, `ineligible ${seed}`);
    }
  });
});
