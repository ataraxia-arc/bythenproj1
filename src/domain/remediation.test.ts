import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDraft } from "./analyze.ts";
import { isAlreadyCounted, matchesEvidenceFilter } from "./evidence-view.ts";
import { providerFaultEnabled } from "./fault-hook.ts";
import { FIXTURE_COVERAGE, FIXTURE_RECORDS, INITIAL_DRAFT } from "./fixture.ts";
import { phaseLabel } from "./investigation.ts";
import { classifyLiveGate } from "./live-gate.ts";
import { buildShareText, copyAcknowledgement, resultAnnouncement, resultLead, resultNarrative } from "./result-copy.ts";
import { isoToHm } from "./time.ts";

function run(draft = INITIAL_DRAFT, excludedIds: readonly string[] = []) {
  return analyzeDraft({
    draft,
    records: FIXTURE_RECORDS,
    excludedIds,
    coverage: FIXTURE_COVERAGE,
  });
}

describe("phase 6.2 canonical result", () => {
  it("keeps the demonstration at 2 of 3 by 09:00 with first support at 09:07", () => {
    const result = run();
    const lead = resultLead(result);
    assert.equal(result.status, "insufficient");
    assert.equal(result.observedDistinctCount, 2);
    assert.deepEqual(result.qualifyingTraderIds, ["A", "D"]);
    assert.equal(isoToHm(result.earliestSupportedTime ?? ""), "09:07");
    assert.equal(result.explanation.thresholdRecordId, "rec-e-0907");
    assert.equal(lead.headline, "2 of 3 by 09:00 UTC");
    assert.equal(lead.support, "First support for 3: 09:07 UTC");
  });

  it("announces an earliest-support change when the observed count does not change", () => {
    const before = run();
    const after = run(INITIAL_DRAFT, ["rec-e-0907"]);
    assert.equal(before.observedDistinctCount, after.observedDistinctCount);
    assert.notEqual(resultAnnouncement(before), resultAnnouncement(after));
    assert.match(resultAnnouncement(after), /09:11 UTC/);
    assert.match(resultAnnouncement(before), /09:07 UTC/);
  });
});

describe("phase 6.2 copy confirmation", () => {
  it("clears Copied when the conclusion changes after an exclusion", () => {
    const before = run();
    const after = run(INITIAL_DRAFT, ["rec-e-0907"]);
    const first = buildShareText({
      draft: INITIAL_DRAFT,
      analysis: before,
      origin: "fictional-fixture",
      excludedCount: 0,
      retrievedAt: null,
    });
    const next = buildShareText({
      draft: INITIAL_DRAFT,
      analysis: after,
      origin: "fictional-fixture",
      excludedCount: 1,
      excludedIds: ["rec-e-0907"],
      retrievedAt: null,
    });
    assert.equal(copyAcknowledgement(first, first), "copied");
    assert.equal(copyAcknowledgement(next, first), "idle");
    assert.match(first, /2026-01-15/);
    assert.match(next, /2026-01-15 09:11:00 UTC/);
    assert.match(first, /fictional demonstration/);
    assert.doesNotMatch(next, /https?:\/\//);
  });
});

describe("phase 6.2 eligibility and empty review", () => {
  it("does not file an already-counted repeat under ineligible actions", () => {
    const result = run();
    const repeat = result.evidence.find((item) => item.recordId === "rec-a-0840");
    assert.ok(repeat);
    assert.equal(isAlreadyCounted(repeat), true);
    assert.equal(repeat.countsTowardDistinct, false);
    assert.equal(matchesEvidenceFilter(repeat, "ineligible"), false);
    assert.equal(matchesEvidenceFilter(repeat, "all"), true);
    const opinion = result.evidence.find((item) => item.recordId === "rec-b-0846");
    assert.ok(opinion);
    assert.equal(matchesEvidenceFilter(opinion, "ineligible"), true);
  });

  it("does not call a populated zero-count review an empty retrieval", () => {
    const early = run({ ...INITIAL_DRAFT, cutoff: "08:31" });
    assert.equal(early.status, "no_qualifying_records");
    assert.equal(early.observedDistinctCount, 0);
    assert.ok(early.evidence.length > 0);
    assert.equal(phaseLabel("empty", early.evidence.length), "None by cutoff");
    assert.equal(phaseLabel("empty", 0), "Empty retrieval");
    assert.match(resultNarrative(early), /0 qualifying traders by cutoff/);
    assert.match(resultNarrative(early), new RegExp(`${early.evidence.length} records reviewed`));
    assert.doesNotMatch(resultNarrative(early), /empty retrieval/i);
  });
});

describe("phase 6.2 production gates", () => {
  it("ignores the provider-error hook outside development", () => {
    assert.equal(providerFaultEnabled(false, "?verify=provider-error"), false);
    assert.equal(providerFaultEnabled(true, "?verify=provider-error"), true);
  });

  it("refuses hosted live when the shared quota gate is not configured", () => {
    assert.equal(
      classifyLiveGate({ keyPresent: true, hosted: true, publicLive: false, quotaConfigured: true }),
      "hosted-off",
    );
    assert.equal(
      classifyLiveGate({ keyPresent: true, hosted: true, publicLive: false, quotaConfigured: false }),
      "no-quota",
    );
    assert.equal(
      classifyLiveGate({ keyPresent: true, hosted: true, publicLive: true, quotaConfigured: false }),
      "no-quota",
    );
    assert.equal(
      classifyLiveGate({ keyPresent: false, hosted: true, publicLive: true, quotaConfigured: true }),
      "no-key",
    );
    assert.equal(
      classifyLiveGate({ keyPresent: true, hosted: false, publicLive: false, quotaConfigured: false }),
      "ready",
    );
  });
});
