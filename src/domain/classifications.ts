import type { EventClassification } from "./types.ts";

export type ClassificationMeta = {
  label: string;
  /** True only when the record can qualify a distinct trader. */
  countsAsExplicitOpening: boolean;
  flagId:
    | "explicit_qualifying_opening"
    | "directional_opinion"
    | "inferred_opening"
    | "position_increase"
    | "position_reduction"
    | "position_closure"
    | "retrospective_disclosure"
    | "unresolved_record";
  flagLabel: string;
};

export const CLASSIFICATION_META: Record<EventClassification, ClassificationMeta> = {
  explicit_opening: {
    label: "Explicit qualifying opening",
    countsAsExplicitOpening: true,
    flagId: "explicit_qualifying_opening",
    flagLabel: "Explicit qualifying opening",
  },
  second_qualifying_report: {
    label: "Second qualifying report",
    countsAsExplicitOpening: true,
    flagId: "explicit_qualifying_opening",
    flagLabel: "Explicit qualifying opening",
  },
  directional_opinion: {
    label: "Directional opinion",
    countsAsExplicitOpening: false,
    flagId: "directional_opinion",
    flagLabel: "Directional opinion",
  },
  inferred_opening: {
    label: "Inferred opening",
    countsAsExplicitOpening: false,
    flagId: "inferred_opening",
    flagLabel: "Inferred opening",
  },
  position_increase: {
    label: "Position increase",
    countsAsExplicitOpening: false,
    flagId: "position_increase",
    flagLabel: "Position increase",
  },
  position_reduction: {
    label: "Position reduction",
    countsAsExplicitOpening: false,
    flagId: "position_reduction",
    flagLabel: "Position reduction",
  },
  position_closure: {
    label: "Position closure",
    countsAsExplicitOpening: false,
    flagId: "position_closure",
    flagLabel: "Position closure",
  },
  retrospective_explicit_opening: {
    label: "Retrospective explicit opening",
    countsAsExplicitOpening: true,
    flagId: "retrospective_disclosure",
    flagLabel: "Retrospective disclosure",
  },
  unresolved: {
    label: "Unresolved record",
    countsAsExplicitOpening: false,
    flagId: "unresolved_record",
    flagLabel: "Unresolved record",
  },
};

export function countsAsExplicitOpening(classification: EventClassification): boolean {
  return CLASSIFICATION_META[classification]?.countsAsExplicitOpening === true;
}
