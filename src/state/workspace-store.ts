import { useMemo } from "react";
import { create } from "zustand";
import { analyzeDraft, draftWithCutoff, proposeCorrections, validateDraft } from "@/domain/analyze";
import { draftFromCoverage, validateAcquisition } from "@/domain/centaur-read";
import {
  liveDraftForWindow,
  narrowerWindow,
  recentReviewWindow,
  supportedAsset,
  UNARMED_LIVE_DRAFT,
} from "@/domain/presets";
import { isAnalyzableSnapshot, sanitizeProviderError } from "@/domain/providers";
import type { AnalysisResult, ClaimDraft, ProviderSnapshot } from "@/domain/types";
import { classifyLiveGate, liveGateMessage, type LiveGate } from "@/domain/live-gate";
import type { DeploymentReport } from "@/domain/deployment-report";
import { createLoadGate, shouldResetLiveSession } from "@/state/load-gate";

export type LockMode = "none" | "time" | "count";

export const LIVE_READY_MESSAGE = "Review the UTC interval, then run the investigation.";

type WorkspaceData = {
  snapshot: ProviderSnapshot;
  draft: ClaimDraft;
  excludedIds: string[];
  lockMode: LockMode;
  selectedId: string | null;
  correctionNotice: string | null;
  /** Claim restored by Reset while a Centaur review is loaded. */
  liveBaseline: ClaimDraft | null;
  /** The interval that was actually sent. Null until the user runs a live investigation. */
  pendingPlan: { start: string; end: string } | null;
  /** True when the composer interval no longer matches the loaded review. */
  windowStale: boolean;
  /** Live mode is selected, but no read has been requested yet. */
  awaitingRun: boolean;
  /** True after the browser clock has supplied a recent review window. */
  clockArmed: boolean;
  validationMessage: string | null;
  /** Server configuration only. Never a credential. */
  liveGate: LiveGate;
  /** Read-only release and database report. Null until the server answers. */
  deploymentReport: DeploymentReport | null;
};

type WorkspaceStore = WorkspaceData & {
  load: () => Promise<void>;
  patchDraft: (patch: Partial<ClaimDraft>) => void;
  keepTime: () => void;
  keepCount: () => void;
  unlock: () => void;
  toggleExcluded: (id: string) => void;
  restoreAll: () => void;
  select: (id: string | null) => void;
  resetClaim: () => void;
  runInvestigation: () => void;
  moveCutoff: (iso: string) => void;
  armRecentWindow: () => void;
  applyLivePreset: (hours: 24 | 48) => void;
  prepareNarrower: () => void;
  startAnother: () => void;
  refreshLiveGate: () => Promise<void>;
};

function analysisOf(state: WorkspaceData): AnalysisResult | null {
  if (state.windowStale || state.awaitingRun) return null;
  if (!isAnalyzableSnapshot(state.snapshot)) return null;
  return analyzeDraft({
    draft: state.draft,
    records: state.snapshot.records,
    excludedIds: state.excludedIds,
    coverage: state.snapshot.coverage,
  });
}

function finish(state: WorkspaceData): WorkspaceData {
  if (state.snapshot.state !== "ready" || state.windowStale || state.awaitingRun) return state;
  let next = state;
  const current = analysisOf(next);
  if (!current) return next;

  if (
    next.lockMode === "time" &&
    current.status !== "invalid_claim" &&
    current.status !== "incomplete_coverage"
  ) {
    const proposal = proposeCorrections(current);
    if (proposal.keepTime.available && proposal.keepTime.nextCount !== null) {
      const countRaw = String(proposal.keepTime.nextCount);
      if (next.draft.countRaw !== countRaw) {
        next = { ...next, draft: { ...next.draft, countRaw } };
      }
    }
  }

  if (
    next.lockMode === "count" &&
    current.status !== "invalid_claim" &&
    current.status !== "incomplete_coverage"
  ) {
    const proposal = proposeCorrections(current);
    if (proposal.keepCount.available && proposal.keepCount.nextCutoff) {
      const nextDraft = draftWithCutoff(next.draft, proposal.keepCount.nextCutoff);
      if (
        nextDraft.cutoff !== next.draft.cutoff ||
        nextDraft.cutoffIso !== next.draft.cutoffIso ||
        nextDraft.startIso !== next.draft.startIso ||
        nextDraft.reviewEndIso !== next.draft.reviewEndIso
      ) {
        next = { ...next, draft: nextDraft };
      }
    }
  }

  const settled = analysisOf(next);
  if (!settled) return next;

  if (settled.status === "invalid_claim" || settled.status === "incomplete_coverage") {
    if (next.lockMode !== "none") {
      return {
        ...next,
        lockMode: "none",
        correctionNotice:
          settled.status === "invalid_claim"
            ? "The correction lock was released because the claim is invalid."
            : "The correction lock was released because coverage is incomplete. No definitive correction is claimed.",
      };
    }
    return { ...next, correctionNotice: null };
  }

  if (next.lockMode === "count" && !settled.earliestSupportedTime) {
    return {
      ...next,
      lockMode: "none",
      correctionNotice:
        "No supported correction time can be determined within the reviewed records.",
    };
  }

  if (next.lockMode === "time" && (settled.observedDistinctCount ?? 0) < 1) {
    return {
      ...next,
      lockMode: "none",
      correctionNotice:
        "No qualifying traders were published by this cutoff, so the count cannot be set to a positive observed number.",
    };
  }

  return { ...next, correctionNotice: null };
}

const loads = createLoadGate();

function liveHolding(): Pick<
  WorkspaceData,
  "snapshot" | "awaitingRun" | "windowStale" | "pendingPlan" | "validationMessage"
> {
  return {
    snapshot: { state: "unavailable", mode: "live", message: LIVE_READY_MESSAGE },
    awaitingRun: true,
    windowStale: true,
    pendingPlan: null,
    validationMessage: null,
  };
}

export const useWorkspace = create<WorkspaceStore>((set, get) => ({
  snapshot: { state: "unavailable", mode: "live", message: LIVE_READY_MESSAGE },
  draft: UNARMED_LIVE_DRAFT,
  excludedIds: [],
  lockMode: "none",
  selectedId: null,
  correctionNotice: null,
  liveBaseline: null,
  pendingPlan: null,
  windowStale: true,
  awaitingRun: true,
  clockArmed: false,
  validationMessage: null,
  liveGate: "unknown",
  deploymentReport: null,

  refreshLiveGate: async () => {
    try {
      const { getDeploymentReport } = await import("@/lib/centaur/deployment-status");
      const deploymentReport = await getDeploymentReport();
      const gate = classifyLiveGate({
        keyPresent: deploymentReport.credential === "present",
        hosted: deploymentReport.hosted,
        publicLive: deploymentReport.publicLive === "enabled",
        quotaConfigured:
          deploymentReport.enforcement === "recorded" &&
          deploymentReport.database === "operational",
      });
      const current = get();
      if (current.awaitingRun && current.snapshot.state === "unavailable") {
        set({
          liveGate: gate,
          deploymentReport,
          snapshot: { state: "unavailable", mode: "live", message: liveGateMessage(gate) },
        });
        return;
      }
      set({ liveGate: gate, deploymentReport });
    } catch {
      set({ liveGate: "unknown", deploymentReport: null });
    }
  },

  load: async () => {
    const mode = "live";
    const request = loads.begin();

    const plan = get().pendingPlan;
    if (!plan) {
      set(liveHolding());
      return;
    }
    set({
      awaitingRun: false,
      windowStale: false,
      snapshot: { state: "loading", mode },
    });
    try {
      const snapshot = await loadLiveFromServer(plan);
      if (
        snapshot.state === "ready" &&
        (snapshot.mode !== "live" ||
          snapshot.provenance.origin !== "centaur" ||
          !isAnalyzableSnapshot(snapshot))
      )
        throw new Error("Unexpected provenance");
      if (!loads.isCurrent(request)) return;
      if (
        shouldResetLiveSession(
          snapshot.state,
          snapshot.state === "ready" ? snapshot.provenance.origin : null,
        )
      ) {
        const ready = snapshot.state === "ready" ? snapshot : null;
        if (!ready || !isAnalyzableSnapshot(ready)) {
          set({ snapshot, awaitingRun: false });
          return;
        }
        const previous = get().draft;
        const generated = draftFromCoverage(
          ready.coverage,
          previous.asset || ready.coverage.assets[0] || "BTC",
        );
        const sameWindow =
          previous.startIso === ready.coverage.windowStart &&
          previous.reviewEndIso === ready.coverage.windowEnd;
        const draft = sameWindow
          ? {
              ...previous,
              asset: supportedAsset(previous.asset),
              startIso: ready.coverage.windowStart,
              reviewEndIso: ready.coverage.windowEnd,
              sessionDate: ready.coverage.windowEnd.slice(0, 10),
            }
          : { ...generated, asset: supportedAsset(previous.asset || generated.asset) };
        set({
          snapshot: ready,
          awaitingRun: false,
          windowStale: false,
          draft,
          liveBaseline: draft,
          excludedIds: [],
          lockMode: "none",
          selectedId: null,
          correctionNotice: null,
          validationMessage: null,
        });
        return;
      }
      set({ snapshot, awaitingRun: false, windowStale: false });
    } catch (error) {
      if (!loads.isCurrent(request)) return;
      set({
        awaitingRun: false,
        windowStale: false,
        snapshot: { state: "error", mode, message: sanitizeProviderError(error) },
      });
    }
  },

  patchDraft: (patch) => {
    const current = get();
    const windowTouched =
      (patch.startIso !== undefined && patch.startIso !== current.draft.startIso) ||
      (patch.reviewEndIso !== undefined && patch.reviewEndIso !== current.draft.reviewEndIso);
    if (windowTouched) {
      loads.begin();
      set({
        ...current,
        draft: { ...current.draft, ...patch },
        liveBaseline: null,
        excludedIds: [],
        windowStale: true,
        awaitingRun: true,
        pendingPlan: null,
        lockMode: "none",
        selectedId: null,
        validationMessage: null,
        correctionNotice:
          "The review interval changed. Previous records are hidden until you run the investigation. Nothing was requested.",
        snapshot: { state: "unavailable", mode: "live", message: LIVE_READY_MESSAGE },
      });
      return;
    }
    if (current.lockMode === "time" && patch.countRaw !== undefined) {
      const { countRaw: _ignored, ...rest } = patch;
      patch = rest;
    }
    if (
      current.lockMode === "count" &&
      (patch.cutoff !== undefined || patch.cutoffIso !== undefined)
    ) {
      const { cutoff: _cutoff, cutoffIso: _cutoffIso, ...rest } = patch;
      patch = rest;
    }
    if (Object.keys(patch).length === 0) return;
    const change = patch.asset !== undefined || patch.direction !== undefined;
    set(
      finish({
        ...current,
        ...(change ? { selectedId: null, lockMode: "none" as const } : {}),
        draft: { ...current.draft, ...patch },
        validationMessage: null,
      }),
    );
  },

  keepTime: () => {
    const current = get();
    const analysis = analysisOf(current);
    if (!analysis) return;
    const proposal = proposeCorrections(analysis);
    if (!proposal.keepTime.available) {
      set({ ...current, lockMode: "none", correctionNotice: proposal.keepTime.message });
      return;
    }
    set(finish({ ...current, lockMode: "time", correctionNotice: null }));
  },

  keepCount: () => {
    const current = get();
    const analysis = analysisOf(current);
    if (!analysis) return;
    const proposal = proposeCorrections(analysis);
    if (!proposal.keepCount.available || !proposal.keepCount.nextCutoff) {
      set({ ...current, lockMode: "none", correctionNotice: proposal.keepCount.message });
      return;
    }
    set(finish({ ...current, lockMode: "count", correctionNotice: null }));
  },

  unlock: () => set({ lockMode: "none", correctionNotice: null }),

  toggleExcluded: (id) => {
    const current = get();
    const excludedIds = current.excludedIds.includes(id)
      ? current.excludedIds.filter((item) => item !== id)
      : [...current.excludedIds, id];
    set(finish({ ...current, excludedIds }));
  },

  restoreAll: () => {
    const current = get();
    set(finish({ ...current, excludedIds: [] }));
  },

  select: (selectedId) => set({ selectedId }),

  resetClaim: () => {
    const current = get();
    if (!current.liveBaseline) return;
    set(
      finish({
        ...current,
        draft: current.liveBaseline,
        excludedIds: [],
        lockMode: "none",
        selectedId: null,
        correctionNotice: null,
        validationMessage: null,
      }),
    );
  },

  runInvestigation: () => {
    const current = get();
    if (current.snapshot.state === "loading") return;
    if (!validateDraft(current.draft).claim) {
      set({ validationMessage: "Check your trader count and cutoff before running." });
      return;
    }
    const start = current.draft.startIso;
    const end = current.draft.reviewEndIso;
    if (!start || !end) {
      set({ validationMessage: "Set a review start and end in UTC. The request was not sent." });
      return;
    }
    const plan = validateAcquisition({ symbols: ["BTC", "ETH", "SOL"], start, end });
    if (!plan.ok) {
      set({ validationMessage: plan.message, windowStale: true, awaitingRun: true });
      return;
    }
    set({
      validationMessage: null,
      pendingPlan: { start, end },
      awaitingRun: false,
      windowStale: false,
    });
    void get().load();
  },

  moveCutoff: (iso: string) => {
    const current = get();
    if (current.lockMode === "count" || current.windowStale || current.awaitingRun) return;
    const analysis = analysisOf(current);
    const claim = analysis?.claim;
    if (!analysis || !claim) return;
    if (analysis.status === "invalid_claim" || analysis.status === "incomplete_coverage") return;
    const ms = Date.parse(iso);
    const start = Date.parse(claim.startTime);
    const end = Date.parse(claim.reviewEndTime);
    if (
      !Number.isFinite(ms) ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      ms < start ||
      ms > end
    )
      return;
    const next = draftWithCutoff(current.draft, new Date(ms).toISOString());
    set(finish({ ...current, draft: next, validationMessage: null }));
  },

  armRecentWindow: () => {
    const current = get();
    if (current.clockArmed) return;
    const draft = liveDraftForWindow(
      recentReviewWindow(48, new Date()),
      supportedAsset(current.draft.asset),
      current.draft.countRaw || "3",
    );
    set({
      draft,
      clockArmed: true,
      correctionNotice: null,
      selectedId: null,
      ...liveHolding(),
    });
  },

  applyLivePreset: (hours) => {
    const current = get();
    loads.begin();
    const draft = liveDraftForWindow(
      recentReviewWindow(hours, new Date()),
      supportedAsset(current.draft.asset),
      current.draft.countRaw || "3",
    );
    set({
      draft: { ...draft, direction: current.draft.direction },
      liveBaseline: null,
      excludedIds: [],
      lockMode: "none",
      selectedId: null,
      correctionNotice:
        "Preset applied. It sets the interval only. Run the investigation to retrieve records.",
      clockArmed: true,
      ...liveHolding(),
    });
  },

  prepareNarrower: () => {
    const current = get();
    const start = current.draft.startIso;
    const end = current.draft.reviewEndIso;
    if (!start || !end) return;
    const next = narrowerWindow(start, end);
    if (!next) return;
    loads.begin();
    const cutoffMs = Math.max(Date.parse(next.start), Date.parse(next.end) - 12 * 60 * 60 * 1000);
    set({
      ...current,
      draft: {
        ...current.draft,
        startIso: next.start,
        reviewEndIso: next.end,
        cutoffIso: new Date(cutoffMs).toISOString(),
        sessionDate: next.end.slice(0, 10),
      },
      windowStale: true,
      awaitingRun: true,
      pendingPlan: null,
      lockMode: "none",
      selectedId: null,
      correctionNotice:
        "A narrower interval is prepared. Run the investigation when you want it retrieved. Nothing was sent automatically.",
      snapshot: { state: "unavailable", mode: "live", message: LIVE_READY_MESSAGE },
    });
  },

  startAnother: () => get().applyLivePreset(48),
}));

async function loadLiveFromServer(
  plan: { start: string; end: string } | null,
): Promise<ProviderSnapshot> {
  const { getLiveSnapshot } = await import("@/lib/centaur/load-live");
  if (!plan) return getLiveSnapshot({ data: {} });
  return getLiveSnapshot({ data: plan });
}

export function useAnalysis(): AnalysisResult | null {
  const snapshot = useWorkspace((state) => state.snapshot);
  const draft = useWorkspace((state) => state.draft);
  const excludedIds = useWorkspace((state) => state.excludedIds);
  const windowStale = useWorkspace((state) => state.windowStale);
  const awaitingRun = useWorkspace((state) => state.awaitingRun);
  return useMemo(() => {
    if (windowStale || awaitingRun) return null;
    if (!isAnalyzableSnapshot(snapshot)) return null;
    return analyzeDraft({
      draft,
      records: snapshot.records,
      excludedIds,
      coverage: snapshot.coverage,
    });
  }, [snapshot, draft, excludedIds, windowStale, awaitingRun]);
}
