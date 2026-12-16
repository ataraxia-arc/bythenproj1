# Analytical engine spec

Implementation note for `src/domain/analyze.ts`. This is the scoring contract. It is not a market forecast.

## Definitions

- S: review start. Inclusive.
- C: claim cutoff. Inclusive. S ≤ C ≤ H.
- H: review end. Inclusive.
- K: requested distinct-trader threshold. A positive integer.
- R: normalized records already in memory.
- X: session-local excluded source ids.
- Q: rows in R that are eligible after X is applied.

Coverage is not part of Q. A coverage failure can withhold the verdict even when Q is non-empty.

All clocks are UTC publication instants. `Date.parse` compares them. The engine does not rewrite a record's timestamp. Reported event time is never the clock.

## Eligibility

A row is in Q only when every one of these holds:

- Source id is present and not in conflict with another row of the same id.
- Trader id trims to a non-empty value other than `unknown`, `null`, or `undefined`.
- Asset and direction match the claim.
- Classification is `explicit_opening`, `second_qualifying_report`, or `retrospective_explicit_opening`.
- Publication timestamp parses to a finite instant.
- That instant is inside [S, H].
- The event id is not in X, and the source-group id, when the row has one, is not in X either. Those two ids are not interchangeable. Excluding a group removes every event from that group. A qualifying event from a different group can still carry the trader.

These never enter Q: directional opinion, inferred opening, position increase, position reduction, position closure, unresolved row, unknown classification, invalid timestamp, wrong asset, opposite direction.

Missing classification fields are not coerced into an opening. The normalizer marks them unclassifiable and the retrieval stays partial.

An explicit opening is a reported classification in a record. It is not evidence that an order was filled at a brokerage.

## Deduplication

1. Rows with the same source id and the same trader, asset, direction, classification, publication instant, and reported event time collapse to one row.
2. Rows with the same source id and any disagreement become one `unresolved` row. Neither version counts. On the feed boundary this also marks retrieval partial.
3. An event trader id that disagrees with the group trader id is unresolved. The normalizer does not pick one.
4. Distinct source ids from the same trader remain. The trader still counts once, at the earliest publication in Q.
5. Excluding one of those reports recomputes Q. A later qualifying report can carry the trader. A position increase cannot.
6. Excluding every qualifying report for a trader removes that trader. It does not remove anyone else.

Input order does not matter. Sort key is publication instant, then trader id, then source id. Invalid timestamps sort after valid ones and are ineligible.

## Count and threshold

For each trader, take the earliest row in Q. Call that sequence T, ordered by the sort key.

- Observed count at C = how many times in T are ≤ C.
- Earliest time supporting K = T[K − 1], or none when T has fewer than K instants.
- If several traders share T[K − 1], the claim stays “at least K”. The observed count at that instant can be greater than K. Keep-count does not rewrite K down to that larger number. Keep-time sets the count to the observed number, which may exceed K.

The explanation object names the counted traders, the threshold record id, how many traders share that instant, and whether the tie exceeds K. The panel reads that object. It does not recount.

## Coverage

| Situation | Count | Earliest time | Verdict |
| --- | --- | --- | --- |
| Complete review, observed ≥ K | definitive | definitive | supported |
| Complete review, 0 < observed < K | definitive | definitive if T reaches K inside H, else none | insufficient |
| Complete review, observed = 0 | 0 | still computed inside H, if any | no qualifying records |
| Partial retrieval inside the window and direction | in-hand lower bound | withheld | incomplete coverage |
| Asset, direction, or window outside the declaration | withheld | withheld | incomplete coverage |
| Invalid claim | withheld | withheld | invalid claim |

A partial review may already contain K traders. That is stated as a lower bound inside the pages reviewed. It is not exhaustive coverage and it does not authorize a corrected earliest time. Zero in-hand rows are not a finding that nobody opened a position.

“No qualifying records observed” is allowed only for a complete covered window.

Corrections are withheld whenever the earliest time is withheld or the observed count is zero. A zero observation is not written back as “at least 0”.

## Corrections

Keep the time: C stays. The count becomes the observed distinct count when that count is positive.

Keep the count: K stays. C becomes the threshold publication when one exists.

If that instant is on a UTC minute and on the draft's session date, the fixture clock stays HH:MM. Otherwise the draft stores absolute `startIso`, `cutoffIso`, and `reviewEndIso`. Truncating 08:40:30 to 08:40 would exclude the trader who established K. Applying the same correction again does not move C.

An invalid claim or incomplete coverage releases the lock. The lock is applied in the store, on top of `proposeCorrections`. The math does not live in the store.

## What the network does not do

Loading a review is separate from scoring it. Excluding, restoring, editing the claim, and either correction call `analyzeDraft` on the rows already held. They do not request another feed page.

## Edge cases verified

- Publication equal to S and equal to C counts. One millisecond after C does not count toward the observed total, but it can still be the threshold inside H.
- `2026-01-15T10:00:00+01:00` is the same instant as `09:00Z`.
- Retrospective publication counts at `writtenAt`, not at the earlier reported event time.
- Out-of-order input matches sorted input on the canonical fixture.
- Empty complete dataset is “no qualifying records”. Empty partial dataset is a lower bound of zero.
- Threshold above the available traders has no correction time. Keep-time can still set the count to the smaller observed number.
- Provider unavailable (`liveAdapter`, and the server loader with no key) returns no rows and does not contain fixture ids.

## Invariants

Checked for seeds 1 through 24, plus the named cases above:

- Reordering R does not change the fingerprint.
- An extra copy of a row, under a new id, does not increase the distinct count.
- Moving C later does not reduce the observed count on a fixed set.
- Increasing K does not produce an earlier threshold time.
- Excluding a qualifying id does not increase the observed count, and does not make the threshold earlier.
- Clearing that exclusion restores the fingerprint.
- Adding an ineligible opinion does not change the observed count.

## Tests

Run `npm test` for the public regression suite. The independent SQL comparison is described in the [setup guide](docs/setup.md).
