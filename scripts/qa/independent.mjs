// Cross-check the engine against PostgreSQL on isolated synthetic inputs. No writes or provider requests.
import assert from "node:assert/strict";
import pg from "pg";
import { analyzeDraft } from "../../src/domain/analyze.ts";
import { FIXTURE_RECORDS, FIXTURE_COVERAGE, INITIAL_DRAFT } from "../../src/domain/fixture.ts";
import { databaseConfig } from "../../src/lib/centaur/database.ts";

const url = process.env.QA_DATABASE_URL;
if (!url || process.env.VERCEL) throw new Error("Provide a local QA_DATABASE_URL");
const db = new pg.Client(databaseConfig(url));
const sql = `
  WITH firsts AS (
    SELECT r->>'traderId' AS trader, min((r->>'publicationTime')::timestamptz) AS first_time
    FROM jsonb_array_elements($1::jsonb) r
    WHERE r->>'asset'='BTC' AND r->>'direction'='long'
      AND r->>'classification' in ('explicit_opening','second_qualifying_report','retrospective_explicit_opening')
      AND (r->>'publicationTime')::timestamptz BETWEEN $2 AND $3
      AND NOT ((r->>'id')=ANY($4::text[]) OR coalesce(r->>'sourceGroupId','')=ANY($4::text[]))
    GROUP BY 1
  )
  SELECT count(*) FILTER (WHERE first_time <= $5)::integer as observed,
         (array_agg(first_time ORDER BY first_time))[$6] as support FROM firsts`;
let n = 0;
try {
  await db.connect();
  for (const rows of [
    FIXTURE_RECORDS,
    [...FIXTURE_RECORDS, ...FIXTURE_RECORDS].reverse(),
    FIXTURE_RECORDS.map((r, i) => ({
      ...r,
      sourceGroupId: "group-" + Math.floor(i / 2),
      publicationTime: i % 2 ? r.publicationTime : "2026-01-15T08:59:00.345Z",
    })),
  ]) {
    for (const excludedIds of [[], ["group-0"], ...FIXTURE_RECORDS.map((r) => [r.id])]) {
      for (const time of [
        "08:00:00.000",
        "08:59:00.344",
        "08:59:00.345",
        "09:00:00.000",
        "09:07:00.000",
        "09:15:00.000",
      ]) {
        for (const threshold of [1, 2, 3, 4]) {
          const { windowStart, windowEnd } = FIXTURE_COVERAGE;
          const cutoffIso = "2026-01-15T" + time + "Z";
          const draft = {
            ...INITIAL_DRAFT,
            startIso: windowStart,
            reviewEndIso: windowEnd,
            cutoffIso,
            countRaw: String(threshold),
          };
          const analysis = analyzeDraft({
            draft,
            records: rows,
            excludedIds,
            coverage: FIXTURE_COVERAGE,
          });
          const { observed, support } = (
            await db.query(sql, [
              JSON.stringify(rows),
              windowStart,
              windowEnd,
              excludedIds,
              cutoffIso,
              threshold,
            ])
          ).rows[0];
          assert.equal(analysis.observedDistinctCount, observed);
          assert.equal(analysis.earliestSupportedTime, support?.toISOString() ?? null);
          n++;
        }
      }
    }
  }
  console.log(n + " comparisons matched for counts and earliest support.");
} finally {
  await db.end();
}
