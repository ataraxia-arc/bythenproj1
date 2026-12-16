/** Domain types for By Then. These are internal models, not a Centaur API schema. */

export type Direction = "long" | "short";

export type DataMode = "fixture" | "live";

/**
 * How a fictional record should be read.
 * Only explicit qualifying classes can increase a distinct-trader count.
 */
export type EventClassification =
  | "explicit_opening"
  | "second_qualifying_report"
  | "directional_opinion"
  | "inferred_opening"
  | "position_increase"
  | "position_reduction"
  | "position_closure"
  | "retrospective_explicit_opening"
  | "unresolved";

export type EvidenceStatus =
  | "supported"
  | "insufficient"
  | "incomplete_coverage"
  | "no_qualifying_records"
  | "invalid_claim";

export type ClaimIssueCode =
  | "count_not_positive_integer"
  | "start_after_cutoff"
  | "cutoff_after_review_end"
  | "asset_missing"
  | "direction_invalid"
  | "time_invalid";

export type ClaimDraft = {
  asset: string;
  direction: Direction;
  /** HH:MM on the session date, interpreted as UTC. */
  start: string;
  cutoff: string;
  reviewEnd: string;
  countRaw: string;
  /** UTC calendar date for the claim clock. Omitted means the demo fixture date. */
  sessionDate?: string;
  /** When all three are set, they replace the HH:MM clock. Used for multi-day live reviews. */
  startIso?: string;
  cutoffIso?: string;
  reviewEndIso?: string;
};

export type ClaimQuery = {
  asset: string;
  direction: Direction;
  startTime: string;
  cutoffTime: string;
  reviewEndTime: string;
  requestedCount: number;
};

export type SourceRecord = {
  id: string;
  traderId: string;
  asset: string;
  direction: Direction;
  classification: EventClassification;
  /** ISO-8601 UTC. This is the time used for eligibility. */
  publicationTime: string;
  /** ISO-8601 UTC, or null when the report does not state an event time. */
  reportedEventTime: string | null;
  /** True only for the Phase 0 fixture. Live Centaur rows must be false. */
  fictional: boolean;
  /**
   * Phase 0 never invents a source URL. Live rows also keep this null:
   * source URLs are not retained until redistribution is permitted.
   */
  sourceUrl: null;
  limitations: readonly string[];
  /**
   * Source-message group id. Event ids are not group ids.
   * Omitted on fixture rows, where each row is its own group.
   */
  sourceGroupId?: string;
};

export type CoverageDeclaration = {
  mode: "fixture" | "centaur";
  assets: readonly string[];
  directions: readonly Direction[];
  windowStart: string;
  windowEnd: string;
  statement: string;
  /**
   * Symbols that were requested but cannot support a definitive verdict.
   * Selecting one of them is incomplete coverage, not an empty market.
   */
  withheldAssets?: Readonly<Record<string, string>>;
  /** Directory ids actually resolved for this read. Absent when the directory was not asked. */
  resolvedAssets?: readonly { symbol: string; id: number }[];
  /** Present on a Centaur retrieval. Absent on the demo fixture. */
  retrieval?: {
    retrievedAt: string;
    requestedStart: string;
    requestedEnd: string;
    /** Null when the provider omitted bounds or pages disagreed. */
    appliedStart: string | null;
    appliedEnd: string | null;
    pagesRead: number;
    usableRecords: number;
    unresolvedRecords: number;
    note: string | null;
  };
};

export type DataProvenance = {
  origin: "fictional-fixture" | "centaur";
  adapterId: string;
  label: string;
  statement: string;
};

export type CoverageAssessment = {
  complete: boolean;
  reasons: readonly string[];
};

export type EvidenceFlagId =
  | "explicit_qualifying_opening"
  | "duplicate_trader_contribution"
  | "directional_opinion"
  | "inferred_opening"
  | "position_increase"
  | "position_reduction"
  | "position_closure"
  | "retrospective_disclosure"
  | "unresolved_record"
  | "unresolved_trader"
  | "invalid_timestamp"
  | "excluded"
  | "outside_cutoff"
  | "outside_review"
  | "not_scored";

export type EvidenceFlag = {
  id: EvidenceFlagId;
  label: string;
};

export type EvidenceAnnotation = {
  recordId: string;
  sourceGroupId: string;
  traderId: string;
  asset: string;
  direction: Direction;
  classification: EventClassification;
  publicationTime: string;
  reportedEventTime: string | null;
  fictional: boolean;
  sourceUrl: null;
  limitations: readonly string[];
  excluded: boolean;
  matchesClaim: boolean;
  inReviewWindow: boolean;
  withinCutoff: boolean;
  countsTowardDistinct: boolean;
  flags: readonly EvidenceFlag[];
  reason: string;
};

export type CountedTrader = {
  traderId: string;
  recordId: string;
  publicationTime: string;
};

/**
 * Explanation derived by the same pass that computes the count.
 * Presentation must read this object rather than re-implement the count.
 */
export type AnalysisExplanation = {
  countedTraders: readonly CountedTrader[];
  /**
   * Distinct first qualifying publications in review order.
   * Produced by the same pass as the count. The chart must plot this list
   * and must not score records itself. Empty when a definitive series is withheld.
   * On a partial lower bound this is only the in-hand cutoff count, not a full history.
   */
  accumulation: readonly CountedTrader[];
  thresholdRecordId: string | null;
  thresholdPublicationTime: string | null;
  /** Distinct traders whose earliest eligible publication equals the threshold instant. */
  tradersSharingThresholdTime: number;
  /**
   * True when traders tied at the threshold instant make the reviewed count
   * strictly larger than K. The claim stays "at least K".
   */
  thresholdExceededByTie: boolean;
  scope: string;
  coverageLimitation: string | null;
};

export type AnalysisResult = {
  status: EvidenceStatus;
  issues: readonly ClaimIssueCode[];
  issueMessages: readonly string[];
  requestedCount: number | null;
  /**
   * Null when a definitive count must be withheld and no in-hand lower bound exists.
   * When `countIsLowerBound` is true, this is the count in the pages already read.
   */
  observedDistinctCount: number | null;
  /** True only for a partial retrieval whose in-hand rows can be counted without a verdict. */
  countIsLowerBound: boolean;
  qualifyingTraderIds: readonly string[];
  qualifyingRecordIds: readonly string[];
  /** Null when no time is supported, or when a definitive time is withheld. */
  earliestSupportedTime: string | null;
  earliestWithheld: boolean;
  earliestWithheldReason: string | null;
  unreachableThreshold: boolean;
  coverage: CoverageAssessment;
  evidence: readonly EvidenceAnnotation[];
  claim: ClaimQuery | null;
  explanation: AnalysisExplanation;
};

export type ProviderSnapshot =
  | { state: "loading"; mode: DataMode }
  | {
      state: "ready";
      mode: DataMode;
      records: readonly SourceRecord[];
      coverage: CoverageDeclaration;
      provenance: DataProvenance;
    }
  | { state: "error"; mode: DataMode; message: string }
  | { state: "unavailable"; mode: "live"; message: string };

/** Server-side adapter boundary. Phase 0 does not perform live reads. */
export interface EvidenceDataAdapter {
  readonly id: DataMode;
  load(): Promise<ProviderSnapshot>;
}
