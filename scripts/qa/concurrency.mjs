// Two independent built Node processes, same clean local PostgreSQL database and QA transport.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import pg from "pg";
import { databaseConfig } from "../../src/lib/centaur/database.ts";
const url = process.env.QA_DATABASE_URL;
if (!url || process.env.VERCEL) throw new Error("Provide a local QA_DATABASE_URL");
const db = new pg.Client(databaseConfig(url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  await db.connect();
  const status = async () =>
    (
      await db.query(
        "SELECT jsonb_array_length(stamps) AS calls, inflight, lease_owner IS NULL AS released FROM bythen_upstream_quota WHERE bucket='global'",
      )
    ).rows[0];
  assert.equal(await status(), undefined, "Use an empty migrated QA store");
  const pages = await Promise.all(
    [4176, 4177].map(async (port) => {
      const p = await browser.newPage();
      await p.goto("http://127.0.0.1:" + port, { waitUntil: "networkidle" });
      return p;
    }),
  );
  const run = async (p) => {
    await p.getByRole("button", { name: "Run investigation" }).click();
    const outcome = p.locator('.metric,[role="alert"]');
    await outcome.waitFor({ timeout: 10000 });
    return outcome.innerText();
  };
  const results = await Promise.all(pages.map(run));
  const winner = results.findIndex((t) => t.includes("2 observed"));
  assert.notEqual(winner, -1);
  const loser = pages[1 - winner];
  assert.match(results[1 - winner], /already in progress/);
  assert.deepEqual(await status(), { calls: 7, inflight: 0, released: true });
  await loser.getByRole("button", { name: "Retry investigation" }).click();
  await loser
    .getByText(/visitor|your.*budget|hourly request/i)
    .first()
    .waitFor({ timeout: 5000 });
  assert.deepEqual(await status(), { calls: 12, inflight: 0, released: true });
  console.log(
    "Two servers shared one lease, then enforced the same 12-call visitor budget and released the lease.",
  );
} finally {
  await browser.close();
  await db.end();
}
