import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLoadGate, shouldResetLiveSession } from "./load-gate.ts";

describe("load generation", () => {
  it("ignores a stale load and resets exclusions only for a new Centaur review", () => {
    const gate = createLoadGate();
    const first = gate.begin();
    const second = gate.begin();
    assert.equal(gate.isCurrent(first), false);
    assert.equal(gate.isCurrent(second), true);
    assert.equal(shouldResetLiveSession("ready", "centaur"), true);
    assert.equal(shouldResetLiveSession("ready", "fictional-fixture"), false);
    assert.equal(shouldResetLiveSession("error", "centaur"), false);
    assert.equal(shouldResetLiveSession("unavailable", null), false);
  });
});
