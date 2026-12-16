import { accumulationSeries } from "@/domain/accumulation";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { stamp } from "./controls";

export function AccumulationChart() {
  const a = useAnalysis();
  const { moveCutoff, lockMode, select } = useWorkspace();
  if (!a?.claim) return null;
  const { startTime: start, reviewEndTime: end, cutoffTime: cut, requestedCount: target } = a.claim;
  const { points, partial } = accumulationSeries(a);
  const t0 = Date.parse(start),
    t1 = Date.parse(end);
  const x = (iso: string) => (100 * (Date.parse(iso) - t0)) / Math.max(1, t1 - t0);
  const last = points.at(-1)?.count ?? 0;
  const max = Math.max(last, Math.min(target, Math.max(4, last * 2)), 1);
  const y = (n: number) => 100 - (100 * n) / max;
  const path =
    "M0,100 " +
    points.map((p) => "H" + x(p.publicationTime) + "V" + y(p.count)).join(" ") +
    "H" +
    (partial ? x(cut) : 100);
  const marks = [...new Set([0, Math.round(max / 2), max])];
  const locked = lockMode === "count" || partial;
  return (
    <figure className="chart">
      <figcaption className="spread">
        <h3>Distinct traders</h3>
        <span>{partial ? "Lower bound" : "By publication time"}</span>
      </figcaption>
      {last === 0 ? (
        <p className="notice">
          {partial
            ? "No qualifying publications in the pages reviewed by this cutoff."
            : "No qualifying openings in this review."}
        </p>
      ) : (
        <>
          <div className="plot">
            {marks.map((n) => (
              <div className="gridline" key={n} style={{ top: y(n) + "%" }}>
                <span>{n}</span>
              </div>
            ))}
            {target <= max && <div className="target" style={{ top: y(target) + "%" }} />}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              role="img"
              aria-label={
                "Accumulation through " +
                stamp(partial ? cut : end) +
                ". " +
                last +
                " distinct traders."
              }
            >
              <path
                d={path}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <div className="cutline" style={{ left: x(cut) + "%" }}>
              <span
                style={{
                  transform: x(cut) > 90 ? "translateX(-100%)" : x(cut) < 10 ? "none" : undefined,
                }}
              >
                Cutoff
              </span>
            </div>
            {points.map((p) => (
              <button
                key={p.publicationTime}
                className={
                  "point" + (p.publicationTime === a.earliestSupportedTime ? " first" : "")
                }
                style={{ left: x(p.publicationTime) + "%", top: y(p.count) + "%" }}
                onClick={() => select(p.records[0].recordId)}
                aria-label={
                  stamp(p.publicationTime) + " UTC, " + p.count + " traders, inspect publication"
                }
              >
                <span
                  style={{
                    left: x(p.publicationTime) < 50 ? 0 : undefined,
                    right: x(p.publicationTime) >= 50 ? 0 : undefined,
                  }}
                >
                  {stamp(p.publicationTime)} · {p.count}
                </span>
              </button>
            ))}
          </div>
          <div className="spread axis">
            <span>{stamp(start)}</span>
            <span>{stamp(end)}</span>
          </div>
          {!locked && (
            <input
              type="range"
              aria-label="Move publication cutoff"
              aria-valuetext={stamp(cut) + " UTC"}
              min={t0}
              max={t1}
              step="1"
              onKeyDown={(e) => {
                const delta: Record<string, number> = {
                  ArrowLeft: -1,
                  ArrowRight: 1,
                  ArrowDown: -1,
                  ArrowUp: 1,
                  PageUp: 60,
                  PageDown: -60,
                };
                if (e.key in delta) {
                  e.preventDefault();
                  moveCutoff(
                    new Date(
                      Math.min(t1, Math.max(t0, Date.parse(cut) + 60000 * delta[e.key])),
                    ).toISOString(),
                  );
                }
              }}
              value={Date.parse(cut)}
              onChange={(e) => moveCutoff(new Date(+e.target.value).toISOString())}
            />
          )}
          <div className="legend">
            {target <= max && <span className="target-key">Target {target}</span>}
            {a.earliestSupportedTime && <span className="support-key">First support</span>}
            {partial && <span>Through cutoff only</span>}
          </div>
        </>
      )}
    </figure>
  );
}
