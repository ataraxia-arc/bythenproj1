import type { EvidenceAnnotation } from "./types.ts";

/** Presentation only. None of these filters change the analytical dataset. */
export type EvidenceFilter = "all" | "qualifying" | "ineligible" | "later" | "excluded";

export function isAlreadyCounted(item: EvidenceAnnotation): boolean {
  return item.flags.some((flag) => flag.id === "duplicate_trader_contribution");
}

export function matchesEvidenceFilter(item: EvidenceAnnotation, filter: EvidenceFilter): boolean {
  if (filter === "all") return true;
  if (filter === "qualifying") return item.countsTowardDistinct;
  if (filter === "excluded") return item.excluded;
  if (filter === "later") return item.inReviewWindow && !item.withinCutoff;
  if (isAlreadyCounted(item)) return false;
  return !item.countsTowardDistinct && !item.excluded && !(item.inReviewWindow && !item.withinCutoff);
}

export function scopedEvidence(
  evidence: readonly EvidenceAnnotation[],
  asset: string,
  direction: string,
): EvidenceAnnotation[] {
  return evidence.filter((item) => item.asset === asset && item.direction === direction);
}
