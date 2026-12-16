import type { AnalysisResult, ClaimDraft, ProviderSnapshot } from "./types.ts";

export type InvestigationPhase =
  | "awaiting_run"
  | "retrieving"
  | "complete"
  | "partial"
  | "empty"
  | "unavailable"
  | "provider_error"
  | "invalid_claim"
  | "ready";

export function acquisitionDiffers(
  draft: ClaimDraft,
  loaded: { start: string; end: string } | null,
): boolean {
  if (!draft.startIso || !draft.reviewEndIso || !loaded) return false;
  return draft.startIso !== loaded.start || draft.reviewEndIso !== loaded.end;
}

export function investigationPhase(input: {
  awaitingRun: boolean;
  snapshot: ProviderSnapshot;
  analysis: AnalysisResult | null;
  refused: boolean;
}): InvestigationPhase {
  if (input.awaitingRun) return "awaiting_run";
  if (input.snapshot.state === "loading") return "retrieving";
  if (input.snapshot.state === "unavailable") return "unavailable";
  if (input.snapshot.state === "error" || input.refused) return "provider_error";
  if (!input.analysis) return "ready";
  if (input.analysis.status === "invalid_claim") return "invalid_claim";
  if (input.analysis.status === "incomplete_coverage" || input.analysis.countIsLowerBound) return "partial";
  if (input.analysis.status === "no_qualifying_records") return "empty";
  if (input.analysis.status === "supported" || input.analysis.status === "insufficient") return "complete";
  return "ready";
}

export function phaseLabel(phase: InvestigationPhase, reviewedCount = 0): string {
  if (phase === "empty" && reviewedCount > 0) return "None by cutoff";
  if (phase === "retrieving") return "Checking admission";
  return PHASE_LABEL[phase];
}

export const PHASE_LABEL: Record<InvestigationPhase, string> = {
  awaiting_run: "Ready",
  retrieving: "Retrieving evidence",
  complete: "Complete review",
  partial: "Partial review",
  empty: "Empty retrieval",
  unavailable: "Unavailable",
  provider_error: "Provider error",
  invalid_claim: "Invalid claim",
  ready: "Ready",
};
