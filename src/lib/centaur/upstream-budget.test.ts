import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createUpstreamBudget } from "./upstream-budget.ts";

describe("process-local upstream budget", () => {
  it("stops once the hourly investigation budget is used and allows a later window", () => {
    const budget = createUpstreamBudget(2, 1_000);
    assert.equal(budget.tryTake(0), true);
    assert.equal(budget.tryTake(10), true);
    assert.equal(budget.tryTake(20), false);
    assert.equal(budget.tryTake(1_000), true);
    assert.equal(budget.tryTake(1_001), false);
    assert.equal(budget.tryTake(1_011), true);
  });
});
