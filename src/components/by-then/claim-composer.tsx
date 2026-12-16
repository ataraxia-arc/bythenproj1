import { useState } from "react";
import { ArrowRight, CalendarDays, ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import { parseCount } from "@/domain/analyze";
import { REVIEW_SYMBOLS, validateAcquisition } from "@/domain/centaur-read";
import { useAnalysis, useWorkspace } from "@/state/workspace-store";
import { Panel } from "./panel";
import { asInput, asIso, clock, day, stamp } from "./controls";

function Dates({ close, loaded }: { close: () => void; loaded: boolean }) {
  const { draft, patchDraft, lockMode } = useWorkspace();
  const [start, setStart] = useState(asInput(draft.startIso));
  const [end, setEnd] = useState(asInput(draft.reviewEndIso));
  const [cut, setCut] = useState(asInput(draft.cutoffIso));
  const change = asIso(start) !== draft.startIso || asIso(end) !== draft.reviewEndIso;
  const plan = validateAcquisition({
    symbols: REVIEW_SYMBOLS,
    start: asIso(start),
    end: asIso(end),
  });
  const error = !plan.ok
    ? plan.message
    : start === end
      ? "The review needs a positive duration."
      : !asIso(cut) || asIso(cut) < asIso(start) || asIso(cut) > asIso(end)
        ? "Place the cutoff inside the review window."
        : Date.parse(asIso(end)) > Date.now()
          ? "Choose a review ending in the past."
          : null;
  return (
    <Panel title="Publication times" close={close}>
      <p className="intro">
        All times are UTC. The review can span up to 48 hours. Evidence after the cutoff can
        establish a later supporting time.
      </p>
      <form
        className="edit"
        onSubmit={(e) => {
          e.preventDefault();
          if (error) return;
          patchDraft({
            startIso: asIso(start),
            reviewEndIso: asIso(end),
            cutoffIso: asIso(cut),
            sessionDate: end.slice(0, 10),
          });
          close();
        }}
      >
        <label>
          Review start
          <input
            type="datetime-local"
            step="any"
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          Publication cutoff
          <input
            data-focus
            type="datetime-local"
            step="any"
            required
            disabled={lockMode === "count" && !change}
            value={cut}
            onChange={(e) => setCut(e.target.value)}
          />
        </label>
        <label>
          Review end
          <input
            type="datetime-local"
            step="any"
            required
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        {error ? (
          <p role="alert">{error}</p>
        ) : loaded && change ? (
          <p>
            Changing the window clears this review and its exclusions. Run again to fetch the new
            window.
          </p>
        ) : null}
        <button className="primary" disabled={!!error}>
          {change ? "Set review window" : "Apply times"}
        </button>
      </form>
    </Panel>
  );
}

function TimeRuler() {
  const { draft, patchDraft, lockMode } = useWorkspace();
  const start = Date.parse(draft.startIso ?? "");
  const end = Date.parse(draft.reviewEndIso ?? "");
  const t = Date.parse(draft.cutoffIso ?? "");
  const ratio = (t - start) / (end - start);
  const ready = Number.isFinite(ratio);
  const p = ready ? ratio * 100 : 75;
  return (
    <div className="ruler">
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: 193 }, (_, i) => (
          <i
            key={i}
            className={
              (i % 24 === 0 ? "major" : i % 4 === 0 ? "medium" : "") +
              ((i / 192) * 100 <= p ? " past" : "")
            }
          />
        ))}
        <div className="needle" style={{ left: p + "%" }}>
          <span style={{ transform: p > 91 ? "translateX(-100%)" : p < 9 ? "none" : undefined }}>
            Cutoff
          </span>
        </div>
        <div className="baseline" style={{ width: p + "%" }} />
      </div>
      <input
        aria-label="Publication cutoff"
        type="range"
        min={ready ? start : 0}
        max={ready ? end : 100}
        step="any"
        value={ready ? t : 75}
        disabled={!ready || lockMode === "count"}
        aria-valuetext={stamp(draft.cutoffIso, true) + " UTC"}
        onKeyDown={(e) => {
          const delta: Record<string, number> = {
            ArrowLeft: -1,
            ArrowDown: -1,
            ArrowRight: 1,
            ArrowUp: 1,
            PageUp: 60,
            PageDown: -60,
          };
          if (e.key in delta) {
            e.preventDefault();
            patchDraft({
              cutoffIso: new Date(
                Math.min(end, Math.max(start, t + delta[e.key] * (e.shiftKey ? 60 : 1) * 60000)),
              ).toISOString(),
            });
          }
        }}
        onChange={(e) =>
          patchDraft({
            cutoffIso: new Date(
              Math.max(start, Math.min(end, Math.round(+e.target.value / 60000) * 60000)),
            ).toISOString(),
          })
        }
      />
      <div className="ruler-labels spread">
        <span>
          {day(draft.startIso)} · {clock(draft.startIso)}
        </span>
        <span>
          {ready ? stamp(new Date((start + end) / 2).toISOString()).replace(", ", " · ") : "…"}
        </span>
        <span>
          {day(draft.reviewEndIso)} · {clock(draft.reviewEndIso)}
        </span>
      </div>
    </div>
  );
}

export function ClaimComposer() {
  const {
    draft,
    patchDraft,
    awaitingRun,
    runInvestigation,
    applyLivePreset,
    clockArmed,
    lockMode,
    unlock,
    snapshot,
    liveGate,
    validationMessage,
  } = useWorkspace();
  const analysis = useAnalysis();
  const [dates, setDates] = useState(false);
  const [editing, setEditing] = useState(false);
  const [count, setCount] = useState(draft.countRaw);
  const loading = snapshot.state === "loading";
  const ready = !!analysis;
  const span = (Date.parse(draft.reviewEndIso ?? "") - Date.parse(draft.startIso ?? "")) / 3600000;
  const blocked = liveGate !== "ready" && liveGate !== "unknown";
  return (
    <section
      className={ready ? "composer compact" : "composer"}
      aria-label="Compose a research question"
    >
      {!ready && <div className="eyebrow">Research question</div>}
      <h1 className="question">
        <span>
          Had at least{" "}
          <button
            className="term"
            disabled={loading || lockMode === "time"}
            aria-label={"Minimum traders, " + draft.countRaw}
            onClick={() => {
              setCount(draft.countRaw);
              setEditing(true);
            }}
          >
            {draft.countRaw}
            <ChevronDown />
          </button>{" "}
          distinct {draft.countRaw === "1" ? "trader" : "traders"}
        </span>{" "}
        <span>
          reported opening{" "}
          <label className="term">
            {draft.asset}
            <ChevronDown />
            <select
              disabled={loading}
              aria-label="Asset"
              value={draft.asset}
              onChange={(e) => patchDraft({ asset: e.target.value })}
            >
              {REVIEW_SYMBOLS.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>{" "}
          <label className="term">
            {draft.direction}s<ChevronDown />
            <select
              disabled={loading}
              aria-label="Position"
              value={draft.direction}
              onChange={(e) =>
                patchDraft({ direction: e.target.value === "long" ? "long" : "short" })
              }
            >
              <option value="long">Longs</option>
              <option value="short">Shorts</option>
            </select>
          </label>
        </span>{" "}
        <span>
          by{" "}
          <button
            className={"term when" + (clock(draft.cutoffIso).length > 5 ? " long-stamp" : "")}
            disabled={!clockArmed || loading || lockMode === "count"}
            aria-label="Edit publication cutoff"
            onClick={() => setDates(true)}
          >
            {stamp(draft.cutoffIso, true)} <small>UTC</small>
            <ChevronDown />
          </button>
          ?
        </span>
      </h1>
      {!ready ? (
        <fieldset disabled={loading} className="window">
          <div className="spread">
            <button className="text-button" onClick={() => setDates(true)} disabled={!clockArmed}>
              <CalendarDays size={16} />
              Review window
              <ChevronRight size={14} />
            </button>
            <div className="presets">
              {([24, 48] as const).map((h) => (
                <button key={h} aria-pressed={span === h} onClick={() => applyLivePreset(h)}>
                  {h}h
                </button>
              ))}
            </div>
          </div>
          <TimeRuler />
        </fieldset>
      ) : (
        <div className="subrow">
          <button onClick={() => setDates(true)}>
            <CalendarDays size={15} />
            {stamp(draft.startIso)} – {stamp(draft.reviewEndIso)} UTC
          </button>
          {lockMode !== "none" && (
            <button onClick={unlock}>Unlock {lockMode === "count" ? "cutoff" : "threshold"}</button>
          )}
        </div>
      )}
      {!ready && (
        <div className="launch">
          <button
            className="primary"
            data-testid="run-investigation"
            disabled={!clockArmed || loading}
            onClick={runInvestigation}
          >
            {loading ? (
              <>
                Reviewing reports
                <LoaderCircle className="spin" />
              </>
            ) : (
              <>
                {snapshot.state === "error" ? "Retry investigation" : "Run investigation"}
                <ArrowRight />
              </>
            )}
          </button>
          <div className="launch-note" role="status">
            {loading
              ? "Retrieving publications from Centaur…"
              : !awaitingRun
                ? null
                : blocked
                  ? "Centaur access is currently unavailable."
                  : "Only published reports count. Each trader counts once."}
          </div>
        </div>
      )}
      {validationMessage && <p role="alert">{validationMessage}</p>}
      {editing && (
        <Panel title="Minimum trader count" close={() => setEditing(false)}>
          <p className="intro">
            Each qualifying trader ID counts once, even with multiple publications.
          </p>
          <form
            className="edit"
            onSubmit={(e) => {
              e.preventDefault();
              if (parseCount(count)) {
                patchDraft({ countRaw: count });
                setEditing(false);
              }
            }}
          >
            <label>
              At least
              <input
                data-focus
                onFocus={(e) => e.target.select()}
                inputMode="numeric"
                value={count}
                onChange={(e) => setCount(e.target.value.trim())}
                required
              />
            </label>
            {!parseCount(count) && <p role="alert">Enter a positive whole number.</p>}
            <button className="primary" disabled={!parseCount(count)}>
              Set threshold
            </button>
          </form>
        </Panel>
      )}
      {dates && <Dates loaded={ready} close={() => setDates(false)} />}
    </section>
  );
}
