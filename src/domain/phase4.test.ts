import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft } from "./analyze.ts";
import { matchesEvidenceFilter, scopedEvidence } from "./evidence-view.ts";
import { providerFaultEnabled } from "./fault-hook.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "./fixture.ts";
import { PHASE_LABEL, acquisitionDiffers, investigationPhase } from "./investigation.ts";
import { liveDraftForWindow, narrowerWindow, recentReviewWindow } from "./presets.ts";
import { buildShareText, resultNarrative } from "./result-copy.ts";

const NOW = new Date("2026-12-16T15:40:23.000Z");

describe("Phase 4 presets and windows", () => {
  it("builds a recent window from the clock, not a stored historical range", () => {
    const day = recentReviewWindow(24, NOW);
    const two = recentReviewWindow(48, NOW);
    assert.equal(day.end, "2026-12-16T15:00:00.000Z");
    assert.equal(day.start, "2026-12-15T15:00:00.000Z");
    assert.equal(two.start, "2026-12-14T15:00:00.000Z");
    assert.equal(Date.parse(day.end) - Date.parse(day.start), 24 * 60 * 60 * 1000);
    assert.notEqual(day.start, "2026-12-14T07:00:00.000Z");
  });

  it("prepares a narrower window without claiming the result", () => {
    const next = narrowerWindow("2026-12-15T00:00:00.000Z", "2026-12-16T00:00:00.000Z");
    assert.deepEqual(next, { start: "2026-12-15T12:00:00.000Z", end: "2026-12-16T00:00:00.000Z" });
    assert.equal(narrowerWindow("later", "earlier"), null);
  });

  it("treats a changed acquisition interval as a new query", () => {
    const draft = liveDraftForWindow({ start: "2026-12-16T00:00:00.000Z", end: "2026-12-16T12:00:00.000Z" });
    assert.equal(acquisitionDiffers(draft, { start: draft.startIso ?? "", end: draft.reviewEndIso ?? "" }), false);
    assert.equal(acquisitionDiffers({ ...draft, startIso: "2026-12-16T01:00:00.000Z" }, { start: draft.startIso ?? "", end: draft.reviewEndIso ?? "" }), true);
  });
});

describe("Phase 4 presentation does not rescore", () => {
  it("filters timeline rows without changing the canonical fixture result", () => {
    const result = analyzeDraft({
      draft: INITIAL_DRAFT,
      records: FIXTURE_RECORDS,
      excludedIds: [],
      coverage: FIXTURE_COVERAGE,
    });
    const visible = scopedEvidence(result.evidence, "BTC", "long").filter((item) => matchesEvidenceFilter(item, "qualifying"));
    assert.equal(result.observedDistinctCount, 2);
    assert.equal(result.status, "insufficient");
    assert.ok(visible.length < result.evidence.length);
    assert.ok(visible.every((item) => item.countsTowardDistinct));
    const later = scopedEvidence(result.evidence, "BTC", "long").filter((item) => matchesEvidenceFilter(item, "later"));
    assert.ok(later.every((item) => !item.countsTowardDistinct));
  });
});

describe("Phase 4 sharing and fault isolation", () => {
  it("copies the fictional conclusion and withholds it from a production fault query", () => {
    const result = analyzeDraft({
      draft: INITIAL_DRAFT,
      records: FIXTURE_RECORDS,
      excludedIds: [],
      coverage: FIXTURE_COVERAGE,
    });
    const text = buildShareText({
      draft: INITIAL_DRAFT,
      analysis: result,
      origin: "fictional-fixture",
      excludedCount: 0,
      retrievedAt: null,
    });
    assert.match(text, /fictional demonstration/);
    assert.match(text, /Observed qualifying traders: 2/);
    assert.match(resultNarrative(result), /Only 2 qualifying traders/);
    assert.doesNotMatch(text, /https?:\/\//);
    assert.equal(providerFaultEnabled(false, "?verify=provider-error"), false);
    assert.equal(providerFaultEnabled(true, "?verify=provider-error"), true);
    assert.equal(providerFaultEnabled(true, ""), false);
  });

  it("does not include a live count before a review is scored", () => {
    const text = buildShareText({
      draft: INITIAL_DRAFT,
      analysis: null,
      origin: null,
      excludedCount: 0,
      retrievedAt: null,
    });
    assert.match(text, /No observed count is included/);
    assert.doesNotMatch(text, /Observed qualifying traders: 2/);
  });
});

describe("Phase 4 investigation phase", () => {
  it("names a partial review separately from a provider error", () => {
    assert.equal(
      investigationPhase({
        awaitingRun: true,
        snapshot: { state: "loading", mode: "live" },
        analysis: null,
        refused: false,
      }),
      "awaiting_run",
    );
    assert.equal(PHASE_LABEL.awaiting_run, "Ready");
    assert.equal(
      investigationPhase({
        awaitingRun: false,
        snapshot: { state: "error", mode: "live", message: "failed" },
        analysis: null,
        refused: false,
      }),
      "provider_error",
    );
  });
});
