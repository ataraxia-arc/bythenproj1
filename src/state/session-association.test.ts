import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft, proposeCorrections } from "../domain/analyze.ts";
import { providerFaultEnabled } from "../domain/fault-hook.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "../domain/fixture.ts";
import { acquisitionDiffers, investigationPhase } from "../domain/investigation.ts";
import { liveDraftForWindow } from "../domain/presets.ts";
import { createLoadGate, shouldResetLiveSession } from "./load-gate.ts";

const window = { start: "2026-12-15T00:00:00.000Z", end: "2026-12-16T00:00:00.000Z" };

describe("investigation state association", () => {
  it("A. an asset change keeps the loaded window and changes the verdict", () => {
    const draft = liveDraftForWindow(window, "BTC", "3");
    const loaded = { start: draft.startIso ?? "", end: draft.reviewEndIso ?? "" };
    assert.equal(acquisitionDiffers({ ...draft, asset: "ETH" }, loaded), false);
    const btc = analyzeDraft({
      draft: INITIAL_DRAFT,
      records: FIXTURE_RECORDS,
      excludedIds: [],
      coverage: FIXTURE_COVERAGE,
    });
    const eth = analyzeDraft({
      draft: { ...INITIAL_DRAFT, asset: "ETH" },
      records: FIXTURE_RECORDS,
      excludedIds: [],
      coverage: FIXTURE_COVERAGE,
    });
    assert.equal(btc.observedDistinctCount, 2);
    assert.equal(eth.observedDistinctCount, null);
    assert.equal(eth.earliestSupportedTime, null);
    assert.notEqual(eth.status, btc.status);
  });

  it("B. changing the review window is a new query and hides the previous result", () => {
    const draft = liveDraftForWindow(window, "BTC", "3");
    const loaded = { start: draft.startIso ?? "", end: draft.reviewEndIso ?? "" };
    const moved = { ...draft, startIso: "2026-12-15T06:00:00.000Z" };
    assert.equal(acquisitionDiffers(moved, loaded), true);
    assert.equal(
      investigationPhase({
        awaitingRun: true,
        snapshot: { state: "unavailable", mode: "live", message: "Waiting." },
        analysis: null,
        refused: false,
      }),
      "awaiting_run",
    );
  });

  it("C and D. a newer load wins, and selecting live does not itself count as a finished review", () => {
    const gate = createLoadGate();
    const pendingLive = gate.begin();
    const switchedToDemo = gate.begin();
    assert.equal(gate.isCurrent(pendingLive), false);
    assert.equal(gate.isCurrent(switchedToDemo), true);
    const another = gate.begin();
    assert.equal(gate.isCurrent(switchedToDemo), false);
    assert.equal(gate.isCurrent(another), true);
  });

  it("E and F. corrections and exclusions stay on the same fixture and move the cutoff locally", () => {
    const initial = analyzeDraft({
      draft: INITIAL_DRAFT,
      records: FIXTURE_RECORDS,
      excludedIds: [],
      coverage: FIXTURE_COVERAGE,
    });
    const proposal = proposeCorrections(initial);
    assert.equal(proposal.keepCount.available, true);
    assert.match(proposal.keepCount.nextCutoff ?? "", /T09:07:00/);
    const withoutE = analyzeDraft({
      draft: INITIAL_DRAFT,
      records: FIXTURE_RECORDS,
      excludedIds: ["rec-e-0907"],
      coverage: FIXTURE_COVERAGE,
    });
    const moved = proposeCorrections(withoutE);
    assert.match(moved.keepCount.nextCutoff ?? "", /T09:11:00/);
    const restored = proposeCorrections(initial);
    assert.equal(restored.keepCount.nextCutoff, proposal.keepCount.nextCutoff);
  });

  it("G and H. a new Centaur review clears exclusions; an error or a stale load must not", () => {
    assert.equal(shouldResetLiveSession("ready", "centaur"), true);
    assert.equal(shouldResetLiveSession("error", "centaur"), false);
    assert.equal(shouldResetLiveSession("ready", "fictional-fixture"), false);
    const gate = createLoadGate();
    const earlierSuccess = gate.begin();
    const failedFollowUp = gate.begin();
    assert.equal(gate.isCurrent(earlierSuccess), false);
    assert.equal(gate.isCurrent(failedFollowUp), true);
    assert.equal(providerFaultEnabled(false, "?verify=provider-error"), false);
  });
});
