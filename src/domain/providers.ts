import type { EvidenceDataAdapter, ProviderSnapshot } from "./types.ts";

/** A ready snapshot may be analysed only when its provenance matches its rows. */
export function isAnalyzableSnapshot(
  snapshot: ProviderSnapshot,
): snapshot is Extract<ProviderSnapshot, { state: "ready" }> {
  if (snapshot.state !== "ready") return false;
  if (snapshot.provenance.origin === "fictional-fixture") {
    return (
      snapshot.mode === "fixture" &&
      snapshot.records.every((record) => record.fictional === true && record.sourceUrl === null)
    );
  }
  if (snapshot.provenance.origin === "centaur") {
    return (
      snapshot.mode === "live" &&
      snapshot.records.every((record) => record.fictional === false && record.sourceUrl === null)
    );
  }
  return false;
}

export const LIVE_UNAVAILABLE_MESSAGE =
  "Live Centaur integration is not connected. Authenticated reads are not available in this phase, and demo records are not being substituted.";

/** Client placeholder. The workbench asks the server instead of using this for live mode. */
export const liveAdapter: EvidenceDataAdapter = {
  id: "live",
  async load(): Promise<ProviderSnapshot> {
    return {
      state: "unavailable",
      mode: "live",
      message: LIVE_UNAVAILABLE_MESSAGE,
    };
  },
};

export const FAULT_MESSAGE = "Controlled provider fault. Demo records were not substituted.";

/**
 * Verification-only adapter. It throws and returns no rows.
 * Selected by `?verify=provider-error`, never by the data-mode control.
 */
export const faultAdapter = {
  id: "fault" as const,
  async load(): Promise<ProviderSnapshot> {
    throw new Error(FAULT_MESSAGE);
  },
};

export function sanitizeProviderError(error: unknown): string {
  if (error instanceof Error && error.message === FAULT_MESSAGE) return FAULT_MESSAGE;
  return "The records could not be loaded.";
}
