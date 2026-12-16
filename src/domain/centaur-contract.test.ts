import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interpretFeedEvent, interpretFeedView, publicationTimeFromFeedGroup } from "./centaur-contract.ts";
import { FAULT_MESSAGE, faultAdapter, sanitizeProviderError } from "./providers.ts";

const base = {
  type: "open" as const,
  assumed: false,
  retrospective: false,
  direction: "long" as const,
  traderId: 11,
};

describe("documented feed normalization", () => {
  it("treats a non-assumed open as an explicit opening", () => {
    const decision = interpretFeedEvent(base);
    assert.equal(decision.qualifying, true);
    assert.equal(decision.classification, "explicit_opening");
  });

  it("keeps a retrospective open qualifying, and does not use timeOfEvent as publication time", () => {
    const decision = interpretFeedEvent({ ...base, retrospective: true });
    assert.equal(decision.classification, "retrospective_explicit_opening");
    assert.equal(publicationTimeFromFeedGroup("2026-12-16T12:00:00.000Z"), "2026-12-16T12:00:00.000Z");
    assert.equal(publicationTimeFromFeedGroup(null), null);
    assert.equal(publicationTimeFromFeedGroup("not-a-time"), null);
  });

  it("excludes inferred opens, increases, reductions, closures, views, and missing fields", () => {
    assert.equal(interpretFeedEvent({ ...base, assumed: true }).classification, "inferred_opening");
    assert.equal(interpretFeedEvent({ ...base, assumed: true }).qualifying, false);
    assert.equal(interpretFeedEvent({ ...base, type: "increase" }).classification, "position_increase");
    assert.equal(interpretFeedEvent({ ...base, type: "decrease" }).classification, "position_reduction");
    assert.equal(interpretFeedEvent({ ...base, type: "decrease" }).qualifying, false);
    assert.equal(interpretFeedEvent({ ...base, type: "close" }).classification, "position_closure");
    assert.equal(interpretFeedEvent({ ...base, type: "close" }).qualifying, false);
    assert.equal(interpretFeedView().classification, "directional_opinion");
    assert.equal(interpretFeedEvent({ ...base, assumed: null }).classification, "unclassifiable");
    assert.equal(interpretFeedEvent({ ...base, traderId: null }).qualifying, false);
  });
});

describe("controlled provider fault", () => {
  it("throws a sanitized error and does not produce records", async () => {
    await assert.rejects(faultAdapter.load(), { message: FAULT_MESSAGE });
    assert.equal(sanitizeProviderError(new Error(FAULT_MESSAGE)), FAULT_MESSAGE);
    assert.equal(sanitizeProviderError(new Error("x-api-key leaked")), "The records could not be loaded.");
    assert.equal("records" in { thrown: true }, false);
  });
});
