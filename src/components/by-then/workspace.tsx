import { useEffect, useRef } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { AccumulationChart } from "./accumulation-chart";
import { ClaimComposer } from "./claim-composer";
import { CorrectionPanel } from "./correction-panel";
import { EvidenceTimeline } from "./evidence-timeline";
import { HeaderBar } from "./header-bar";
import { SourceInspector } from "./source-inspector";
import { RecordFooter, ResultHero } from "./verification-panel";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";

export function Workspace() {
  const { snapshot, armRecentWindow, refreshLiveGate, awaitingRun, startAnother } = useWorkspace();
  const ready = !!useAnalysis();
  const wasReady = useRef(false);
  useEffect(() => {
    armRecentWindow();
    void refreshLiveGate();
  }, [armRecentWindow, refreshLiveGate]);
  useEffect(() => {
    if (ready) document.querySelector<HTMLElement>("#verdict")?.focus({ preventScroll: true });
    if (wasReady.current !== ready) {
      window.scrollTo(0, 0);
      if (!ready)
        document.querySelector<HTMLElement>(".question button")?.focus({ preventScroll: true });
    }
    wasReady.current = ready;
  }, [ready]);
  return (
    <div className="app">
      <a href="#question" className="skip">
        Skip to question
      </a>
      <HeaderBar />
      <main id="question" className={ready ? "review" : "compose"}>
        {ready && (
          <div className="spread reviewtop">
            <div className="eyebrow">Research question</div>
            <button onClick={startAnother}>
              <Plus />
              New investigation
            </button>
          </div>
        )}
        <ClaimComposer />
        {!awaitingRun && (snapshot.state === "error" || snapshot.state === "unavailable") && (
          <div role="alert" className="notice">
            <strong>Investigation unavailable</strong> {snapshot.message}
          </div>
        )}
        {ready && (
          <>
            <ResultHero />
            <div className="analysis">
              <AccumulationChart />
              <CorrectionPanel />
            </div>
            <EvidenceTimeline />
            <RecordFooter />
            <SourceInspector />
          </>
        )}
      </main>
      <footer className="spread">
        <a href="https://www.centaur.io/" rel="noreferrer" target="_blank">
          Data from Centaur <ArrowUpRight />
        </a>
        <span>All publication times in UTC</span>
      </footer>
    </div>
  );
}
