import { isoToHm } from "./time.ts";
import type { ClaimDraft } from "./types.ts";

/** Live composer before the browser clock is read. Not a historical example. */
export const UNARMED_LIVE_DRAFT: ClaimDraft = {
  asset: "BTC",
  direction: "long",
  start: "",
  cutoff: "",
  reviewEnd: "",
  countRaw: "3",
};

/** Last completed UTC hour, then the requested duration. Never a stored historical window. */
export function recentReviewWindow(hours: 24 | 48, now: Date): { start: string; end: string } {
  const endMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 0, 0);
  return {
    start: new Date(endMs - hours * 60 * 60 * 1000).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

/** Second half of a window, as a prepared interval. Does not imply a new read. */
export function narrowerWindow(start: string, end: string): { start: string; end: string } | null {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const mid = startMs + Math.floor((endMs - startMs) / 2);
  return { start: new Date(mid).toISOString(), end: new Date(endMs).toISOString() };
}

export function liveDraftForWindow(
  window: { start: string; end: string },
  asset = "BTC",
  countRaw = "3",
): ClaimDraft {
  const endMs = Date.parse(window.end);
  const startMs = Date.parse(window.start);
  const cutoffMs = Number.isFinite(endMs) && Number.isFinite(startMs) ? Math.max(startMs, endMs - 12 * 60 * 60 * 1000) : startMs;
  const cutoffIso = new Date(cutoffMs).toISOString();
  return {
    asset,
    direction: "long",
    start: isoToHm(window.start) || "00:00",
    cutoff: isoToHm(cutoffIso) || "00:00",
    reviewEnd: isoToHm(window.end) || "00:00",
    countRaw,
    sessionDate: window.end.slice(0, 10),
    startIso: window.start,
    cutoffIso,
    reviewEndIso: window.end,
  };
}

export function supportedAsset(asset: string): "BTC" | "ETH" | "SOL" {
  if (asset === "ETH" || asset === "SOL") return asset;
  return "BTC";
}
