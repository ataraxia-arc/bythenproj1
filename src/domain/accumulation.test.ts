import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft } from "./analyze.ts";
import { accumulationSeries } from "./accumulation.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "./fixture.ts";
import { isoToHm } from "./time.ts";
import type { AnalysisResult, CountedTrader } from "./types.ts";

function run(excludedIds: readonly string[] = []) {
  return analyzeDraft({
    draft: INITIAL_DRAFT,
    records: FIXTURE_RECORDS,
    excludedIds,
    coverage: FIXTURE_COVERAGE,
  });
}

describe("accumulation series", () => {
  it("steps once per distinct trader and ignores repeated reports", () => {
    const result = run();
    assert.deepEqual(
      result.explanation.accumulation.map((row) => row.recordId),
      ["rec-a-0832", "rec-d-0856", "rec-e-0907", "rec-f-0911"],
    );
    const series = accumulationSeries(result);
    assert.deepEqual(
      series.points.map((point) => point.count),
      [1, 2, 3, 4],
    );
    assert.equal(series.thresholdMarked, true);
    assert.equal(series.partial, false);
    assert.equal(series.points[2]?.records[0]?.recordId, "rec-e-0907");
  });

  it("drops an excluded trader and moves the third step to 09:11", () => {
    const result = run(["rec-e-0907"]);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "09:11");
    const series = accumulationSeries(result);
    assert.deepEqual(
      series.points.map((point) => point.records[0]?.recordId),
      ["rec-a-0832", "rec-d-0856", "rec-f-0911"],
    );
    assert.equal(series.points[2]?.count, 3);
  });

  it("keeps traders who share a publication instant on one step", () => {
    const tied: CountedTrader[] = [
      { traderId: "A", recordId: "a", publicationTime: "2026-01-15T09:07:00.000Z" },
      { traderId: "B", recordId: "b", publicationTime: "2026-01-15T09:07:00Z" },
      { traderId: "C", recordId: "c", publicationTime: "2026-01-15T09:11:00.000Z" },
    ];
    const series = accumulationSeries(stub(tied));
    assert.equal(series.points.length, 2);
    assert.equal(series.points[0]?.count, 2);
    assert.deepEqual(
      series.points[0]?.records.map((row) => row.traderId),
      ["A", "B"],
    );
    assert.equal(series.points[1]?.count, 3);
  });
});

function stub(accumulation: readonly CountedTrader[]): AnalysisResult {
  return {
    status: "insufficient",
    issues: [],
    issueMessages: [],
    requestedCount: 3,
    observedDistinctCount: 2,
    countIsLowerBound: false,
    qualifyingTraderIds: [],
    qualifyingRecordIds: [],
    earliestSupportedTime: "2026-01-15T09:07:00.000Z",
    earliestWithheld: false,
    earliestWithheldReason: null,
    unreachableThreshold: false,
    coverage: { complete: true, reasons: [] },
    evidence: [],
    claim: null,
    explanation: {
      countedTraders: [],
      accumulation,
      thresholdRecordId: "b",
      thresholdPublicationTime: "2026-01-15T09:07:00.000Z",
      tradersSharingThresholdTime: 2,
      thresholdExceededByTie: false,
      scope: "",
      coverageLimitation: null,
    },
  };
}
