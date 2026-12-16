import { BookOpen, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/state/workspace-store";
import { Panel } from "./panel";
import { DeploymentFacts } from "./deployment-facts";

export function HeaderBar() {
  const [section, setSection] = useState<"method" | "status" | null>(null);
  const [busy, setBusy] = useState(false);
  const { liveGate, refreshLiveGate } = useWorkspace();
  const available = liveGate === "ready";
  return (
    <header className="mast spread">
      <div className="brand">
        <svg width="38" height="36" viewBox="0 0 38 36" fill="currentColor" aria-hidden="true">
          <path d="M1 29h36v2H1zM2 26A17 17 0 0 1 30.1 12L15 26ZM19 26l17-16-8 16Z" />
        </svg>
        By Then
      </div>
      <nav>
        <button onClick={() => setSection("method")}>
          <BookOpen size={17} />
          Methodology
        </button>
        <button className="status" onClick={() => setSection("status")}>
          <i className={available ? "dot on" : "dot"} />
          Data status
        </button>
      </nav>
      {section === "method" && (
        <Panel title="How to read the evidence" close={() => setSection(null)}>
          <div className="prose">
            <h3>One trader, one contribution</h3>
            <p>
              Each distinct Centaur trader ID counts at its first eligible publication in the
              review. Repeated reports add no extra traders. Two IDs may belong to the same person.
            </p>
            <h3>What qualifies</h3>
            <p>
              We count explicit reports of opening the selected position. An inferred opening,
              opinion, increase, reduction or close cannot count. A retrospective report counts on
              publication.
            </p>
            <h3>Publication time</h3>
            <p>
              The clock uses Centaur’s source-message timestamp, <code>writtenAt</code>. Both
              boundaries and the cutoff are inclusive. A timestamp cannot establish when the post
              first became visible, whether it changed, or whether a trade executed.
            </p>
            <h3>Testing a claim</h3>
            <p>
              Keep cutoff sets the threshold to the observed count when positive. Keep count moves
              the cutoff to the first publication that reaches the requested count. Tied traders
              enter together. Excluding a publication removes its entire group locally. Another
              report can still carry that trader.
            </p>
            <h3>Limits of this review</h3>
            <p>
              A review covers up to 48 hours within Centaur’s rolling seven-day feed. We read up to
              two pages of 100 groups per asset. Gaps withhold the verdict and earliest support.
              Even a finished feed covers only tracked reports. By Then does not offer trading
              advice.
            </p>
            <a href="https://docs.centaur.io/" target="_blank" rel="noreferrer">
              Centaur documentation <ArrowUpRight />
            </a>
          </div>
        </Panel>
      )}
      {section === "status" && (
        <Panel title="Centaur connection" close={() => setSection(null)}>
          <p role="status" className="intro">
            {busy
              ? "Checking configuration…"
              : available
                ? "This server is configured for live reviews."
                : liveGate === "unknown"
                  ? "The server status could not be confirmed."
                  : "Live investigations are unavailable. You can still compose a question."}
          </p>
          <DeploymentFacts />
          <button
            className="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await refreshLiveGate();
              setBusy(false);
            }}
          >
            Check again
          </button>
        </Panel>
      )}
    </header>
  );
}
