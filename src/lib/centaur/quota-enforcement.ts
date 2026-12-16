import { randomUUID } from "node:crypto";
import pg from "pg";
import { enforcementRecordBucket } from "../../domain/deployment-report.ts";
import { databaseConfig } from "./database.ts";
import { QUOTA_WINDOW_MS } from "./shared-quota.ts";
import {
  acquireInflightInTransaction,
  releaseLease,
  reserveInTransaction,
} from "./postgres-quota.ts";

/** Deployment-only. Exercise the real transactions with two clients and isolated keys. */
export async function proveSharedEnforcement(url: string, release: string) {
  const record = enforcementRecordBucket(release);
  if (!record) throw new Error("Unknown release");
  const prefix = "zverify:" + randomUUID() + ":";
  const leases = [0, 1].map(() => ({ owner: randomUUID(), prefix }));
  const clients = leases.map(() => new pg.Client(databaseConfig(url)));
  const [a, b] = clients;
  const visitorKey = "a".repeat(16);
  const input = {
    now: Date.now(),
    visitorKey,
    windowMs: QUOTA_WINDOW_MS,
    globalLimit: 1,
    visitorLimit: 1,
  };
  const connected: pg.Client[] = [];
  try {
    for (const client of clients) {
      await client.connect();
      connected.push(client);
    }
    // Pin both transactions even on a transaction-pooling proxy.
    await Promise.all(clients.map((c) => c.query("BEGIN")));
    const ids = await Promise.all(
      clients.map(async (c) => (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid),
    );
    await Promise.all(clients.map((c) => c.query("COMMIT")));
    if (ids[0] === ids[1]) throw new Error("Connections were not independent");
    const held = await Promise.all(
      clients.map((c, i) => acquireInflightInTransaction(c, 60000, leases[i])),
    );
    if (held.filter(Boolean).length !== 1) throw new Error("Concurrent leases");
    const winner = leases[held.indexOf(true)];
    await releaseLease(b, leases[held.indexOf(false)]);
    const results = await Promise.all(clients.map((c) => reserveInTransaction(c, input, winner)));
    if (
      results.filter((r) => r.ok).length !== 1 ||
      !results.some((r) => !r.ok && r.scope === "global")
    ) {
      throw new Error("Last slot race failed");
    }
    const denied = await reserveInTransaction(b, { ...input, globalLimit: 2 }, winner);
    if (denied.ok || denied.scope !== "visitor") throw new Error("Visitor limit failed");
    await releaseLease(a, winner);
    if (!(await acquireInflightInTransaction(b, 60000, leases[1])))
      throw new Error("Release failed");
    await a.query(
      "INSERT INTO bythen_upstream_quota (bucket, stamps) VALUES ($1, $2::jsonb) ON CONFLICT (bucket) DO UPDATE SET stamps = EXCLUDED.stamps",
      [
        record,
        JSON.stringify({
          release,
          engine: "postgres",
          admitted: true,
          denied: true,
          leased: true,
          connections: 2,
          race: true,
        }),
      ],
    );
  } finally {
    await Promise.allSettled(connected.map((c) => c.query("ROLLBACK")));
    if (connected.length === 2)
      await a
        .query("DELETE FROM bythen_upstream_quota WHERE bucket IN ($1,$2)", [
          prefix + "global",
          prefix + "v:" + visitorKey,
        ])
        .finally(() => Promise.allSettled(connected.map((c) => c.end())));
    else await Promise.allSettled(connected.map((c) => c.end()));
  }
}
