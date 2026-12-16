import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { CLASSIFICATION_META } from "@/domain/classifications";
import {
  scopedEvidence,
  matchesEvidenceFilter,
  isAlreadyCounted,
  type EvidenceFilter,
} from "@/domain/evidence-view";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { stamp } from "./controls";
export function EvidenceTimeline() {
  const [filter, setFilter] = useState<EvidenceFilter>("all");
  const { draft, excludedIds, restoreAll, toggleExcluded, select } = useWorkspace();
  const a = useAnalysis();
  if (!a) return null;
  const records = scopedEvidence(a.evidence, draft.asset, draft.direction);
  const shown = records.filter((r) => matchesEvidenceFilter(r, filter));
  return (
    <section className="timeline">
      <div className="spread tools">
        <h2>Publications</h2>
        <div className="inline">
          {excludedIds.length > 0 && (
            <button onClick={restoreAll}>Restore all ({excludedIds.length})</button>
          )}
          <select
            aria-label="Filter publications"
            value={filter}
            onChange={(e) => setFilter(e.target.value as EvidenceFilter)}
          >
            <option value="all">All reports</option>
            <option value="qualifying">Counted</option>
            <option value="later">After cutoff</option>
            <option value="ineligible">Ineligible</option>
            <option value="excluded">Excluded</option>
          </select>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="notice">
          {records.length === 0
            ? "No publications for this position in the returned records."
            : "No publications match this filter."}
        </p>
      ) : null}
      <ul>
        {shown.map((row) => (
          <li key={row.recordId} data-excluded={row.excluded}>
            <button className="publication" onClick={() => select(row.recordId)}>
              <time dateTime={row.publicationTime}>{stamp(row.publicationTime)}</time>
              <span>Trader {row.traderId}</span>
              <span>
                {CLASSIFICATION_META[row.classification].flagLabel.replace(" qualifying", "")}
              </span>
              <span className={row.countsTowardDistinct ? "counted" : ""}>
                {row.excluded
                  ? "Excluded"
                  : row.countsTowardDistinct
                    ? "Counted"
                    : isAlreadyCounted(row)
                      ? "Repeat"
                      : !row.withinCutoff
                        ? "After cutoff"
                        : "Ineligible"}
              </span>
              <ChevronRight />
            </button>
            <button className="exclude" onClick={() => toggleExcluded(row.sourceGroupId)}>
              {row.excluded ? "Restore" : "Exclude"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
