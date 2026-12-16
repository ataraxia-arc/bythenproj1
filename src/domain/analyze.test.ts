import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft, claimSentence, proposeCorrections } from "./analyze.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "./fixture.ts";
import { fixtureAdapter } from "./fixture.ts";
import { liveAdapter } from "./providers.ts";
import { isoToHm } from "./time.ts";
import type { ClaimDraft } from "./types.ts";

function run(draft: ClaimDraft = INITIAL_DRAFT, excludedIds: readonly string[] = []) {
  return analyzeDraft({
    draft,
    records: FIXTURE_RECORDS,
    excludedIds,
    coverage: FIXTURE_COVERAGE,
  });
}

describe("canonical fixture", () => {
  it("finds two distinct traders by 09:00 and an earliest time of 09:07", () => {
    const result = run();
    assert.equal(result.status, "insufficient");
    assert.equal(result.requestedCount, 3);
    assert.equal(result.observedDistinctCount, 2);
    assert.deepEqual(result.qualifyingTraderIds, ["A", "D"]);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "09:07");
    assert.equal(result.earliestWithheld, false);
    assert.equal(
      claimSentence(INITIAL_DRAFT),
      "Since 08:00 UTC, at least 3 tracked traders had reported opening BTC long positions by 09:00 UTC.",
    );
  });

  it("does not count opinions, inferences, position increases, or duplicate traders", () => {
    const result = run();
    const byId = new Map(result.evidence.map((item) => [item.recordId, item]));
    assert.equal(byId.get("rec-b-0846")?.countsTowardDistinct, false);
    assert.equal(byId.get("rec-c-0849")?.countsTowardDistinct, false);
    assert.equal(byId.get("rec-d-0858")?.countsTowardDistinct, false);
    assert.equal(byId.get("rec-a-0832")?.countsTowardDistinct, true);
    assert.equal(byId.get("rec-a-0840")?.countsTowardDistinct, false);
    assert.equal(byId.get("rec-a-0840")?.flags.some((flag) => flag.id === "duplicate_trader_contribution"), true);
    assert.equal(byId.get("rec-e-0907")?.flags.some((flag) => flag.id === "outside_cutoff"), true);
    assert.equal(byId.get("rec-e-0907")?.flags.some((flag) => flag.id === "retrospective_disclosure"), true);
    assert.equal(result.qualifyingTraderIds.includes("B"), false);
    assert.equal(result.qualifyingTraderIds.includes("C"), false);
  });

  it("uses publication time, so E's earlier reported event does not support 09:00", () => {
    const atEvent = run({ ...INITIAL_DRAFT, cutoff: "08:52" });
    assert.equal(atEvent.observedDistinctCount, 1);
    assert.deepEqual(atEvent.qualifyingTraderIds, ["A"]);
    const atPublication = run({ ...INITIAL_DRAFT, cutoff: "09:07" });
    assert.equal(atPublication.observedDistinctCount, 3);
    assert.deepEqual(atPublication.qualifyingTraderIds, ["A", "D", "E"]);
    assert.equal(atPublication.status, "supported");
  });

  it("moves the earliest supported time to 09:11 when E is excluded", () => {
    const result = run(INITIAL_DRAFT, ["rec-e-0907"]);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "09:11");
    assert.equal(result.observedDistinctCount, 2);
  });

  it("keeps trader A when only the first report is excluded", () => {
    const result = run(INITIAL_DRAFT, ["rec-a-0832"]);
    assert.equal(result.observedDistinctCount, 2);
    assert.deepEqual(result.qualifyingTraderIds, ["A", "D"]);
    assert.equal(result.evidence.find((item) => item.recordId === "rec-a-0840")?.countsTowardDistinct, true);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "09:07");
  });

  it("does not let a position increase preserve trader D", () => {
    const result = run(INITIAL_DRAFT, ["rec-d-0856"]);
    assert.deepEqual(result.qualifyingTraderIds, ["A"]);
    assert.equal(result.evidence.find((item) => item.recordId === "rec-d-0858")?.countsTowardDistinct, false);
  });

  it("reports an unreachable threshold after enough qualifying records are excluded", () => {
    const result = run(INITIAL_DRAFT, ["rec-a-0832", "rec-a-0840", "rec-d-0856", "rec-e-0907"]);
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(result.unreachableThreshold, true);
    assert.equal(proposeCorrections(result).keepCount.available, false);
    assert.match(proposeCorrections(result).keepCount.message, /No supported correction time/);
  });

  it("supports the claim after the cutoff moves to the earliest time for three traders", () => {
    const initial = run();
    const proposal = proposeCorrections(initial);
    assert.equal(proposal.keepCount.available, true);
    assert.equal(isoToHm(proposal.keepCount.nextCutoff ?? ""), "09:07");
    const corrected = run({ ...INITIAL_DRAFT, cutoff: isoToHm(proposal.keepCount.nextCutoff ?? "") });
    assert.equal(corrected.status, "supported");
    assert.equal(corrected.observedDistinctCount, 3);
  });

  it("supports the claim after the count is set to the observed number", () => {
    const initial = run();
    const proposal = proposeCorrections(initial);
    assert.equal(proposal.keepTime.nextCount, 2);
    const corrected = run({ ...INITIAL_DRAFT, countRaw: String(proposal.keepTime.nextCount) });
    assert.equal(corrected.status, "supported");
    assert.equal(corrected.observedDistinctCount, 2);
    assert.equal(corrected.requestedCount, 2);
  });
});

describe("claim guards", () => {
  it("rejects a non-positive count without producing a verdict", () => {
    const result = run({ ...INITIAL_DRAFT, countRaw: "0" });
    assert.equal(result.status, "invalid_claim");
    assert.equal(result.observedDistinctCount, null);
    assert.equal(result.earliestSupportedTime, null);
    assert.ok(result.issues.includes("count_not_positive_integer"));
  });

  it("rejects a cutoff that precedes the review start", () => {
    const result = run({ ...INITIAL_DRAFT, start: "09:30", cutoff: "09:00", reviewEnd: "09:40" });
    assert.equal(result.status, "invalid_claim");
    assert.ok(result.issues.includes("start_after_cutoff"));
  });

  it("rejects a review end that precedes the cutoff", () => {
    const result = run({ ...INITIAL_DRAFT, reviewEnd: "08:30" });
    assert.equal(result.status, "invalid_claim");
    assert.ok(result.issues.includes("cutoff_after_review_end"));
  });

  it("withholds a verdict when the asset is outside fixture coverage", () => {
    const result = run({ ...INITIAL_DRAFT, asset: "ETH" });
    assert.equal(result.status, "incomplete_coverage");
    assert.equal(result.observedDistinctCount, null);
    assert.equal(result.earliestSupportedTime, null);
    assert.equal(result.earliestWithheld, true);
    assert.equal(proposeCorrections(result).keepCount.available, false);
    assert.equal(proposeCorrections(result).keepTime.available, false);
  });

  it("withholds a verdict for shorts and for a review window outside coverage", () => {
    const shorts = run({ ...INITIAL_DRAFT, direction: "short" });
    assert.equal(shorts.status, "incomplete_coverage");
    assert.equal(shorts.earliestWithheld, true);
    const wide = run({ ...INITIAL_DRAFT, reviewEnd: "10:00" });
    assert.equal(wide.status, "incomplete_coverage");
    assert.equal(wide.observedDistinctCount, null);
    assert.equal(wide.earliestSupportedTime, null);
  });

  it("does not turn a zero observation into a positive corrected count", () => {
    const result = run({ ...INITIAL_DRAFT, cutoff: "08:10", countRaw: "3" });
    assert.equal(result.status, "no_qualifying_records");
    assert.equal(result.observedDistinctCount, 0);
    const proposal = proposeCorrections(result);
    assert.equal(proposal.keepTime.available, false);
    assert.equal(proposal.keepTime.nextCount, null);
    assert.match(proposal.keepTime.message, /cannot be corrected to a positive number/);
  });

  it("returns no qualifying records when the covered window contains none by the cutoff", () => {
    const result = run({ ...INITIAL_DRAFT, cutoff: "08:10", countRaw: "1" });
    assert.equal(result.status, "no_qualifying_records");
    assert.equal(result.observedDistinctCount, 0);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "08:32");
  });

  it("finds no correction time when the review ends before the threshold is reached", () => {
    const result = run({ ...INITIAL_DRAFT, reviewEnd: "09:05" });
    assert.equal(result.status, "insufficient");
    assert.equal(result.earliestSupportedTime, null);
    assert.match(proposeCorrections(result).keepCount.message, /No supported correction time/);
  });
});

describe("data adapters", () => {
  it("labels every fixture record as fictional and refuses source links", async () => {
    const snapshot = await fixtureAdapter.load();
    assert.equal(snapshot.state, "ready");
    if (snapshot.state !== "ready") return;
    assert.equal(snapshot.provenance.origin, "fictional-fixture");
    assert.equal(snapshot.records.length, 8);
    assert.ok(snapshot.records.every((record) => record.fictional === true && record.sourceUrl === null));
  });

  it("does not substitute fixture records when live integration is unavailable", async () => {
    const snapshot = await liveAdapter.load();
    assert.equal(snapshot.state, "unavailable");
    assert.equal("records" in snapshot, false);
  });
});
