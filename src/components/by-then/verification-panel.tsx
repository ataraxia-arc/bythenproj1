import { useState } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { buildShareText, resultAnnouncement } from "@/domain/result-copy";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { stamp } from "./controls";
import { Panel } from "./panel";

export function ResultHero() {
  const analysis = useAnalysis();
  const { draft, snapshot, excludedIds, select, resetClaim, prepareNarrower } = useWorkspace();
  const [copied, setCopied] = useState("");
  const [fallback, setFallback] = useState(false);
  if (!analysis || snapshot.state !== "ready") return null;
  const {
    observedDistinctCount: count,
    requestedCount: target,
    claim,
    earliestSupportedTime: first,
    status,
    explanation,
  } = analysis;
  const text = buildShareText({
    draft,
    analysis,
    origin: snapshot.provenance.origin,
    excludedCount: excludedIds.length,
    excludedIds,
    retrievedAt: snapshot.coverage.retrieval?.retrievedAt ?? null,
  });
  const partial = status === "incomplete_coverage";
  const verdict = {
    supported: "Supported",
    insufficient: "Below threshold",
    no_qualifying_records: "None by cutoff",
    incomplete_coverage: "Incomplete coverage",
    invalid_claim: "Invalid question",
  }[status];
  return (
    <section className="result" aria-label="Investigation result">
      <div className="spread tools">
        <div className="eyebrow">Reviewed evidence</div>
        <div className="inline">
          <button onClick={resetClaim}>
            <RotateCcw />
            Reset claim
          </button>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                setCopied(text);
              } catch {
                setFallback(true);
              }
            }}
          >
            {copied === text ? (
              <>
                <Check />
                Copied
              </>
            ) : (
              <>
                <Copy />
                Copy conclusion
              </>
            )}
          </button>
        </div>
      </div>
      <p className="sr-only" role="status">
        {resultAnnouncement(analysis)}
      </p>
      <div className="summary" tabIndex={-1} id="verdict">
        <div>
          <h2>{verdict}</h2>
          <p className="metric" data-testid="observed">
            {analysis.countIsLowerBound ? "At least " : ""}
            <strong>{count ?? "—"}</strong> observed <span>/</span> {target} requested
          </p>
        </div>
        <dl className="when-summary">
          <div>
            <dt>Publication cutoff</dt>
            <dd>{stamp(claim?.cutoffTime)} UTC</dd>
          </div>
          <div>
            <dt>Earliest support</dt>
            <dd>
              {first ? (
                <button onClick={() => select(explanation.thresholdRecordId)}>
                  {stamp(first)} UTC
                </button>
              ) : partial ? (
                "Withheld"
              ) : (
                "Not reached"
              )}
            </dd>
          </div>
        </dl>
      </div>
      {explanation.thresholdExceededByTie && (
        <p className="notice">
          {explanation.tradersSharingThresholdTime} traders first qualified together. The total can
          exceed the requested count at that instant.
        </p>
      )}
      {partial && (
        <div className="notice">
          {analysis.coverage.reasons.join(" ")} The observed count is a lower bound. Both
          corrections are withheld.{" "}
          <button onClick={prepareNarrower}>Prepare a shorter review</button>
        </div>
      )}
      {fallback && (
        <Panel title="Copy conclusion" close={() => setFallback(false)}>
          <p className="intro">
            Clipboard access is blocked. Select the text below to copy it manually.
          </p>
          <textarea data-focus readOnly rows={12} onFocus={(e) => e.target.select()} value={text} />
        </Panel>
      )}
    </section>
  );
}

export function RecordFooter() {
  const { snapshot, draft } = useWorkspace();
  if (snapshot.state !== "ready") return null;
  const c = snapshot.coverage,
    r = c.retrieval;
  if (!r) return null;
  const id = c.resolvedAssets?.find((x) => x.symbol === draft.asset)?.id;
  return (
    <details className="receipt">
      <summary>Retrieval details</summary>
      <dl className="facts">
        <div>
          <dt>Retrieved</dt>
          <dd>{stamp(r.retrievedAt, true)} UTC</dd>
        </div>
        <div>
          <dt>Centaur asset</dt>
          <dd>
            {draft.asset} {id ? "#" + id : "unresolved"}
          </dd>
        </div>
        <div>
          <dt>Applied window</dt>
          <dd>
            {r.appliedStart && r.appliedEnd
              ? stamp(r.appliedStart) + " — " + stamp(r.appliedEnd) + " UTC"
              : "Varied or unavailable"}
          </dd>
        </div>
        <div>
          <dt>Finished assets</dt>
          <dd>{c.assets.join(", ") || "None"}</dd>
        </div>
        <div>
          <dt>All assets combined</dt>
          <dd>
            {r.pagesRead} pages · {r.usableRecords} usable · {r.unresolvedRecords} unresolved
          </dd>
        </div>
      </dl>
      {Object.values(c.withheldAssets ?? {}).map((reason, i) => (
        <p key={i}>{reason}</p>
      ))}
      <p>
        Only the retrieved Centaur feed was reviewed. Publication timestamps cannot verify
        historical visibility or exchange execution.
      </p>
    </details>
  );
}
