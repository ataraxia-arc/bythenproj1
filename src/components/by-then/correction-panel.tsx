import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { proposeCorrections } from "@/domain/analyze";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { stamp } from "./controls";

export function CorrectionPanel() {
  const { keepTime, keepCount, lockMode, unlock, correctionNotice } = useWorkspace();
  const a = useAnalysis();
  if (!a) return null;
  const p = proposeCorrections(a);
  return (
    <section className="corrections">
      <h3>Test a correction</h3>
      <p>
        {lockMode === "none"
          ? "Choose what stays fixed as you change the evidence."
          : "The other value updates with your evidence."}
      </p>
      {(
        [
          [
            "time",
            "Keep cutoff",
            p.keepTime.available
              ? "Set count to " + p.keepTime.nextCount
              : a.countIsLowerBound
                ? "Needs complete coverage"
                : "No positive count",
            p.keepTime.available,
            keepTime,
          ],
          [
            "count",
            "Keep count",
            p.keepCount.nextCutoff
              ? stamp(p.keepCount.nextCutoff) + " UTC"
              : a.countIsLowerBound
                ? "Needs complete coverage"
                : "Threshold not reached",
            p.keepCount.available,
            keepCount,
          ],
        ] as const
      ).map(([kind, label, detail, enabled, apply]) => (
        <button
          key={kind}
          aria-pressed={kind === lockMode}
          disabled={!enabled}
          onClick={kind === lockMode ? unlock : apply}
        >
          <span>
            {label}
            <small>{kind === lockMode ? "Locked · click to unlock" : detail}</small>
          </span>
          {kind === lockMode ? <LockKeyhole /> : enabled ? <ArrowUpRight /> : null}
        </button>
      ))}
      {correctionNotice && <p role="status">{correctionNotice}</p>}
    </section>
  );
}
