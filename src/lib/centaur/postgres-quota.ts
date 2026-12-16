import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { databaseConfig } from "./database.ts";
import {
  pruneAndAdmit,
  type QuotaStore,
  type ReserveInput,
  type ReserveResult,
} from "./shared-quota.ts";

type Row = {
  bucket: string;
  stamps: unknown;
  inflight: number;
  inflight_until: number | string;
  lease_owner?: string;
  db_now?: string;
};
type Client = { query(text: string, params?: unknown[]): Promise<{ rows: Row[] }> };
type Lease = { owner: string; prefix: string };

function stamps(value: unknown): number[] {
  if (!Array.isArray(value) || !value.every(Number.isSafeInteger))
    throw new Error("Invalid quota row");
  return value;
}

async function transaction<T>(client: Client, fn: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

const clock = "floor(extract(epoch from clock_timestamp()) * 1000)::bigint AS db_now";
async function ensureBucket(client: Client, key: string) {
  await client.query(
    "INSERT INTO bythen_upstream_quota (bucket) VALUES ($1) ON CONFLICT (bucket) DO NOTHING",
    [key],
  );
}

export async function reserveInTransaction(
  client: Client,
  input: ReserveInput,
  lease: Lease,
): Promise<ReserveResult> {
  return transaction(client, async () => {
    const global = lease.prefix + "global";
    const visitor = lease.prefix + "v:" + input.visitorKey;
    await ensureBucket(client, visitor);
    const { rows } = await client.query(
      `SELECT bucket, stamps, inflight, inflight_until, lease_owner, ${clock} FROM bythen_upstream_quota
       WHERE bucket IN ($1,$2) ORDER BY bucket FOR UPDATE`,
      [global, visitor],
    );
    const g = rows.find((r) => r.bucket === global);
    const v = rows.find((r) => r.bucket === visitor);
    const now = Number(g?.db_now);
    if (
      !g ||
      !v ||
      !Number.isSafeInteger(now) ||
      g.lease_owner !== lease.owner ||
      !(Number(g.inflight_until) > now)
    ) {
      throw new Error("Inactive quota lease");
    }
    const decision = pruneAndAdmit(stamps(g.stamps), stamps(v.stamps), { ...input, now });
    if (!decision.admit) return { ok: false, scope: decision.scope ?? "global" };
    await client.query(
      "UPDATE bythen_upstream_quota SET stamps = CASE WHEN bucket = $1 THEN $3::jsonb ELSE $4::jsonb END WHERE bucket IN ($1,$2)",
      [
        global,
        visitor,
        JSON.stringify(decision.globalStamps),
        JSON.stringify(decision.visitorStamps),
      ],
    );
    return { ok: true };
  });
}

export async function acquireInflightInTransaction(
  client: Client,
  leaseMs: number,
  lease: Lease,
): Promise<boolean> {
  return transaction(client, async () => {
    const global = lease.prefix + "global";
    await ensureBucket(client, global);
    const { rows } = await client.query(
      `SELECT inflight, inflight_until, ${clock} FROM bythen_upstream_quota WHERE bucket = $1 FOR UPDATE`,
      [global],
    );
    const row = rows[0];
    const now = Number(row?.db_now);
    if (!Number.isSafeInteger(now)) throw new Error("Missing quota clock");
    if (row.inflight > 0 && now < Number(row.inflight_until)) return false;
    await client.query(
      "UPDATE bythen_upstream_quota SET inflight = 1, inflight_until = $2, lease_owner = $3 WHERE bucket = $1",
      [global, now + leaseMs, lease.owner],
    );
    return true;
  });
}

export async function releaseLease(client: Client, lease: Lease) {
  await client.query(
    "UPDATE bythen_upstream_quota SET inflight = 0, inflight_until = 0, lease_owner = NULL WHERE bucket = $1 AND lease_owner = $2",
    [lease.prefix + "global", lease.owner],
  );
}

let pool: Pool | undefined;
export async function getPostgresQuotaStore(databaseUrl: string): Promise<QuotaStore> {
  if (!pool) {
    const { default: pg } = await import("pg");
    pool ??= new pg.Pool(databaseConfig(databaseUrl));
    if (!pool.listenerCount("error"))
      pool.on("error", () => console.error("[quota] Idle connection lost"));
  }
  const db = pool;
  const lease = { owner: randomUUID(), prefix: "" };
  async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = await db.connect();
    try {
      const result = await fn(client);
      client.release();
      return result;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }
  return {
    reserve: (input) => withClient((client) => reserveInTransaction(client, input, lease)),
    acquireInflight: (_, ms) =>
      withClient((client) => acquireInflightInTransaction(client, ms, lease)),
    releaseInflight: () => withClient((client) => releaseLease(client, lease)),
  };
}
