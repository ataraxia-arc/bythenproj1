import { CLASSIFICATION_META } from "@/domain/classifications";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { Panel } from "./panel";
import { stamp } from "./controls";
export function SourceInspector() {
  const { selectedId, select, toggleExcluded } = useWorkspace();
  const a = useAnalysis();
  const row = a?.evidence.find((r) => r.recordId === selectedId);
  if (!row || !a) return null;
  return (
    <Panel title={"Trader " + row.traderId} close={() => select(null)}>
      <p className="intro" role="status">
        {row.reason}
      </p>
      <dl className="facts">
        <div>
          <dt>Position</dt>
          <dd>
            {row.asset} {row.direction}
          </dd>
        </div>
        <div>
          <dt>Published</dt>
          <dd>{stamp(row.publicationTime, true)} UTC</dd>
        </div>
        <div>
          <dt>Classification</dt>
          <dd>{CLASSIFICATION_META[row.classification].label}</dd>
        </div>
        <div>
          <dt>Centaur event</dt>
          <dd>{row.recordId}</dd>
        </div>
        <div>
          <dt>Publication group</dt>
          <dd>{row.sourceGroupId}</dd>
        </div>
        <div>
          <dt>Observed now</dt>
          <dd>
            {a.countIsLowerBound ? "At least " : ""}
            {a.observedDistinctCount} of {a.requestedCount}
          </dd>
        </div>
      </dl>
      <p className="intro">
        This affects all records from this publication in your current review. Source text and links
        are withheld.
      </p>
      <button className="primary" onClick={() => toggleExcluded(row.sourceGroupId)}>
        {row.excluded ? "Restore publication" : "Exclude publication"}
      </button>
    </Panel>
  );
}
