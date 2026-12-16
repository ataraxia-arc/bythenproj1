# Production verification · 16 December 2026 UTC

**Live investigation passed** on [bythen-mocha.vercel.app](https://bythen-mocha.vercel.app/) with the unchanged application release `ae37ac5ec433`.

## Production safeguards

Vercel supplied the Neon connection through the server-side `DATABASE_URL`. The production-only Centaur credential was present. Deployment `dpl_Fw2Jvn8S5fNMkPQyvVSwvSjiBsDs` applied both migrations. Its two independent PostgreSQL clients verified exclusive acquisition, stale-owner protection, exactly one successful final-slot reservation, global and visitor denials, and lease release and reacquisition in isolated buckets. The production status panel confirmed connection and proof with access off.

The switch was then set to 1 as a sensitive production-only variable. Deployment `dpl_EHdW2B3uG3n9ed4knJagT55KnKxt` applied zero additional migrations and repeated the proof successfully. The public alias resolved to this deployment. Chromium at 1440, 768, 390 and 320 CSS pixels confirmed the release, production environment, enabled state, keyboard behavior and absence of tested credential markers in application responses.

## Authenticated evidence

At 15:45:55.196 UTC the public server returned three pages with 51 usable records and zero unresolved records across BTC, ETH and SOL. The Vercel runtime summary independently recorded a ready response in 11,052 ms. The requested and applied windows ran from 14 December 15:00 through 16 December 15:00 UTC. The initial cutoff was 16 December 03:00 UTC. Each asset finished in one page, so this retrieval did not exercise a second cursor.

| Position | Timeline rows | Distinct by cutoff | Distinct by review end |
| --- | ---: | ---: | ---: |
| BTC long | 21 | 3 | 3 |
| BTC short | 18 | 5 | 6 |
| ETH long | 4 | 0 | 0 |
| ETH short | 6 | 4 | 5 |
| SOL long | 2 | 0 | 0 |
| SOL short | 0 | 0 | 0 |

The default BTC long threshold of three was supported. A separate browser check grouped eligible timeline publications by trader ID and took each first timestamp. All six observed counts and the number of distinct accumulation steps matched. This check used normalized evidence and cannot independently validate the upstream classifications or historical availability of posts.

## Correction and sensitivity check

Using the same BTC short evidence, a two-trader claim at the first qualifying publication yielded one observed. Keep cutoff lowered the threshold to one. Restoring the requested two and choosing Keep count moved the cutoff to 14 December 23:01:04 UTC, matching the independently derived second publication. Excluding its group moved support to 23:20:06 UTC. Restoration returned the original time and count. The copied conclusion contained the actual window, corrected cutoff, observed count, earliest support and retrieval time. Only the status and initial investigation made server POST requests. No browser-to-provider call or page exception was observed.

These are observations from a single review of tracked publications. Feed revisions may change later results. There is no claim of exchange execution or complete market coverage. The 378 regression tests, lint and typecheck passed. The original recovery files retain the earlier disconnected status as historical evidence.
