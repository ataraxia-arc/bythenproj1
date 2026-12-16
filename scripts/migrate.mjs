import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { pendingMigrations } from "./migration-plan.mjs";
import { databaseConfig } from "../src/lib/centaur/database.ts";
import { quotaDatabaseUrl } from "../src/lib/centaur/shared-quota.ts";

const url = quotaDatabaseUrl();
const dir = new URL("../migrations/", import.meta.url);
async function migrate() {
  if (!url) {
    if (process.env.CENTAUR_ALLOW_PUBLIC_LIVE?.trim() === "1") throw new Error();
    console.log("[migrate] No shared database configured. Hosted reads disabled.");
    return;
  }
  const client = new pg.Client(databaseConfig(url));
  try {
    await client.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('bythen-migrate'))");
    await client.query(
      "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
    );
    const { rows } = await client.query("SELECT name FROM _migrations");
    const files = pendingMigrations(
      await readdir(dir),
      rows.map((row) => row.name),
    );
    for (const { name } of files) {
      await client.query(await readFile(new URL(name, dir), "utf8"));
      await client.query("INSERT INTO _migrations (name) VALUES ($1)", [name]);
    }
    await client.query("COMMIT");
    console.log("[migrate] Quota schema ready. Applied", files.length);
  } finally {
    await client.end();
  }
}
migrate().catch(() => {
  console.error("[migrate] Quota migration failed. Check connectivity, TLS and schema privileges.");
  process.exitCode = 1;
});
