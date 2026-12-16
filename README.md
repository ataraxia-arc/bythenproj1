# By Then

By Then tests whether enough distinct traders had reported opening a position by a particular time, then shows how to correct the claim when the evidence falls short.

**[Open By Then](https://bythen-mocha.vercel.app/)** · [Production evidence](PRODUCTION_VERIFICATION_REPORT.md) · [Setup and deployment](docs/setup.md) · [Scoring rules](ANALYTICAL_ENGINE_SPEC.md)

## What could you have said by then?

A trader posts twice. A second trader describes an earlier trade after your deadline. Counting posts inflates the result, and using trade time gives the later disclosure credit too soon. By Then counts each qualifying Centaur trader ID once, at the first eligible publication in the review.

![A research question about three BTC longs with a movable UTC cutoff](docs/question.png)

**Try it.** Pick BTC, ETH or SOL, choose longs or shorts, then edit the trader threshold and UTC cutoff. Run the review. When coverage is complete, the step chart shows when each new trader entered the count. Select a point or publication to inspect its classification.

| Hold fixed | What changes |
| --- | --- |
| **Keep cutoff** | Set the threshold to the positive count supported at that instant. |
| **Keep count** | Move the cutoff to the first publication that reaches the requested threshold. Tied traders enter together. |

Exclude a publication group and watch the active correction update. Another report can still carry that trader. Restore the group, reset the claim or copy a conclusion with the review window and exclusions. These edits reuse the loaded records.

## A real correction

On 14 December 2026, the second qualifying BTC short report in one review appeared at **23:01:04 UTC**. Excluding that publication moved the earliest support to **23:20:06 UTC**. Restoring it moved the cutoff back by 19 minutes and 2 seconds.

![Production review showing the corrected two-trader claim and the first-support step](docs/correction.png)

The authenticated retrieval covered **14 December 15:00 through 16 December 15:00 UTC, 2026**. Centaur returned 51 usable records across three pages, with zero unresolved records. At the original 03:00 UTC cutoff on 16 December, three BTC long traders and five BTC short traders qualified. A separate count of first publications matched all six asset and direction combinations. These screenshots capture that historical production session. A fresh review will use a different window.

## How Centaur powers the result

```mermaid
flowchart LR
  Q[React question] -->|UTC window| S[TanStack Start server]
  S <-->|Lease and call budget| P[(PostgreSQL)]
  S <-->|Asset IDs and trade feed| C[Centaur v2]
  S -->|Normalized events and coverage| A[analyzeDraft in browser]
  A --> V[Verdict and timeline]
  V -->|Local exclusions and corrections| A
```

The Vercel function resolves tickers through Centaur’s asset directory, reads the trade feed and checks every page’s applied window. Only the server handles the key. The browser receives publication metadata without original messages, names or source links. [The scorer](src/domain/analyze.ts) uses the source message’s `writtenAt` time. An explicit retrospective report qualifies only when published. Inferred opens, views, increases, reductions and closes cannot add traders.

## Run locally

Use Node.js 24, npm 11 and Bash. For a live review, obtain a key from Centaur account settings under **API Keys**. Skip the two credential lines to explore the question composer offline.

```bash
git clone https://github.com/ataraxia-arc/bythenproj1.git
cd bythenproj1
npm ci
read -rsp "Centaur API key " CENTAUR_API_KEY
export CENTAUR_API_KEY
npm run dev
```

Open [localhost](http://127.0.0.1:5173). Keep the development server private. Stop it with Ctrl+C and run `unset CENTAUR_API_KEY`.

For hosting, configure `CENTAUR_API_KEY` and `CENTAUR_QUOTA_DATABASE_URL` or `DATABASE_URL` as server secrets. Keep `CENTAUR_ALLOW_PUBLIC_LIVE` off through the first deployment. Run `npm run db:migrate` and `npm run db:verify` against the target database. The build also runs both. Enable public reads only after **Data status** confirms the hosted proof. See [the complete PostgreSQL and Vercel commands](docs/setup.md).

## Verification and limits

Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`. The public suite contains **127 tests**. The earlier 378-test checkpoint included retired hosting and authentication tests. Synthetic fixtures are restricted to engineering checks. The public workspace has no sample mode or fallback results.

Reviews cover up to 48 hours within a rolling seven-day feed, with at most two pages of 100 groups per asset. Partial coverage can yield a lower bound, while earliest support and corrections are withheld. Trader IDs may represent overlapping identities. Publication timestamps cannot prove historical visibility, subsequent edits or exchange execution. Results describe the reviewed feed only.

[MIT license](LICENSE) · Centaur data and third-party dependencies remain subject to their own terms.
