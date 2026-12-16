import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { releaseId } from "./release-id.mjs";

test("release id is a twelve-character commit prefix", () => {
  assert.match(releaseId(), /^[0-9a-f]{12}$/);
});

test("checked-in release stamp is twelve hex characters", () => {
  const stamp = readFileSync(new URL("./release-stamp.txt", import.meta.url), "utf8").trim();
  assert.match(stamp, /^[0-9a-f]{12}$/);
});
