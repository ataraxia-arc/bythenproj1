import { CLASSIFICATION_META, countsAsExplicitOpening } from "./classifications.ts";
import { compareIso, FIXTURE_DATE, formatIsoUtc, hmToIsoOn, isExactUtcMinute, isHm, isoToHm, utcDate } from "./time.ts";
import type {
  AnalysisExplanation,
  AnalysisResult,
  ClaimDraft,
  ClaimIssueCode,
  ClaimQuery,
  CountedTrader,
  CoverageAssessment,
  CoverageDeclaration,
  EvidenceAnnotation,
  EvidenceFlag,
  EvidenceStatus,
  SourceRecord,
} from "./types.ts";

export const STATUS_COPY: Record<EvidenceStatus, string> = {
  supported: "Supported within reviewed records.",
  insufficient: "Insufficient qualifying reports within reviewed records.",
  incomplete_coverage: "Incomplete coverage.",
  no_qualifying_records: "No qualifying records observed.",
  invalid_claim: "Invalid claim.",
};

const ISSUE_COPY: Record<ClaimIssueCode, string> = {
  count_not_positive_integer: "Trader count must be a positive whole number.",
  start_after_cutoff: "Review start must be at or before the cutoff.",
  cutoff_after_review_end: "Cutoff must be at or before the review end.",
  asset_missing: "Choose an asset.",
  direction_invalid: "Direction must be long or short.",
  time_invalid: "Enter a valid UTC time. The entered value was not rewritten.",
};

export function issueMessage(code: ClaimIssueCode): string {
  return ISSUE_COPY[code];
}

export function parseCount(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function draftDate(draft: ClaimDraft): string | null {
  if (!draft.sessionDate) return FIXTURE_DATE;
  return /^\d{4}-\d{2}-\d{2}$/.test(draft.sessionDate) ? draft.sessionDate : null;
}

function instant(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function validateDraft(draft: ClaimDraft): {
  issues: ClaimIssueCode[];
  claim: ClaimQuery | null;
} {
  const issues: ClaimIssueCode[] = [];
  if (!draft.asset) issues.push("asset_missing");
  if (draft.direction !== "long" && draft.direction !== "short") issues.push("direction_invalid");

  const absolute = Boolean(draft.startIso || draft.cutoffIso || draft.reviewEndIso);
  let startTime: string | null;
  let cutoffTime: string | null;
  let reviewEndTime: string | null;
  if (absolute) {
    startTime = instant(draft.startIso);
    cutoffTime = instant(draft.cutoffIso);
    reviewEndTime = instant(draft.reviewEndIso);
    if (!startTime || !cutoffTime || !reviewEndTime) issues.push("time_invalid");
  } else {
    const date = draftDate(draft);
    startTime = date ? hmToIsoOn(date, draft.start) : null;
    cutoffTime = date ? hmToIsoOn(date, draft.cutoff) : null;
    reviewEndTime = date ? hmToIsoOn(date, draft.reviewEnd) : null;
    if (!startTime || !cutoffTime || !reviewEndTime || !isHm(draft.start) || !isHm(draft.cutoff) || !isHm(draft.reviewEnd)) {
      issues.push("time_invalid");
    }
  }

  const requestedCount = parseCount(draft.countRaw);
  if (requestedCount === null) issues.push("count_not_positive_integer");

  if (startTime && cutoffTime && compareIso(startTime, cutoffTime) > 0) {
    issues.push("start_after_cutoff");
  }
  if (cutoffTime && reviewEndTime && compareIso(cutoffTime, reviewEndTime) > 0) {
    issues.push("cutoff_after_review_end");
  }

  if (issues.length > 0 || !startTime || !cutoffTime || !reviewEndTime || requestedCount === null) {
    return { issues, claim: null };
  }

  return {
    issues,
    claim: {
      asset: draft.asset,
      direction: draft.direction,
      startTime,
      cutoffTime,
      reviewEndTime,
      requestedCount,
    },
  };
}

export function assessCoverage(claim: ClaimQuery, coverage: CoverageDeclaration): CoverageAssessment {
  const reasons: string[] = [];
  const demo = coverage.mode === "fixture";
  if (!coverage.assets.includes(claim.asset)) {
    const specific = coverage.withheldAssets?.[claim.asset];
    if (specific) {
      reasons.push(specific);
    } else if (demo) {
      reasons.push(`The demo fixture does not cover ${claim.asset}.`);
    } else {
      reasons.push(`The retrieved review does not cover ${claim.asset}.`);
    }
  }
  if (!coverage.directions.includes(claim.direction)) {
    if (demo) {
      reasons.push(
        `The demo fixture does not cover ${claim.direction} positions${coverage.assets.includes(claim.asset) ? ` in ${claim.asset}` : ""}.`,
      );
    } else {
      reasons.push(`The retrieved review does not cover ${claim.direction} positions.`);
    }
  }
  if (
    compareIso(claim.startTime, coverage.windowStart) < 0 ||
    compareIso(claim.reviewEndTime, coverage.windowEnd) > 0
  ) {
    reasons.push(
      demo
        ? `The review window is not fully inside fixture coverage (${formatIsoUtc(coverage.windowStart)}–${formatIsoUtc(coverage.windowEnd)} on the demo date).`
        : `The review window is not fully inside the retrieved range (${formatIsoUtc(coverage.windowStart)}–${formatIsoUtc(coverage.windowEnd)}).`,
    );
  }
  return { complete: reasons.length === 0, reasons };
}

function byPublication(a: SourceRecord, b: SourceRecord): number {
  const left = publicationMs(a.publicationTime);
  const right = publicationMs(b.publicationTime);
  const leftOk = left !== null;
  const rightOk = right !== null;
  if (leftOk && rightOk && left !== right) return left - right;
  if (leftOk !== rightOk) return leftOk ? -1 : 1;
  const trader = traderKey(a.traderId) ?? a.traderId;
  const other = traderKey(b.traderId) ?? b.traderId;
  if (trader !== other) return trader < other ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function publicationMs(value: string): number | null {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Blank and sentinel identities never qualify a trader. */
export function traderKey(traderId: string): string | null {
  const trimmed = traderId.trim();
  if (!trimmed) return null;
  const lowered = trimmed.toLowerCase();
  if (lowered === "unknown" || lowered === "null" || lowered === "undefined") return null;
  return trimmed;
}

function isExcluded(record: SourceRecord, excludedIds: ReadonlySet<string>): boolean {
  if (excludedIds.has(record.id)) return true;
  const group = record.sourceGroupId;
  return group !== undefined && excludedIds.has(group);
}

function sameInstant(a: string, b: string): boolean {
  const left = publicationMs(a);
  const right = publicationMs(b);
  return left !== null && left === right;
}

function equivalentEvidence(a: SourceRecord, b: SourceRecord): boolean {
  return (
    a.traderId === b.traderId &&
    a.asset === b.asset &&
    a.direction === b.direction &&
    a.classification === b.classification &&
    (a.sourceGroupId ?? "") === (b.sourceGroupId ?? "") &&
    sameInstant(a.publicationTime, b.publicationTime) &&
    (a.reportedEventTime ?? "") === (b.reportedEventTime ?? "")
  );
}

function markUnresolved(record: SourceRecord, note: string): SourceRecord {
  return {
    ...record,
    classification: "unresolved",
    limitations: record.limitations.includes(note) ? record.limitations : [...record.limitations, note],
  };
}

/**
 * Collapse exact duplicate rows. Conflicting rows that share a source id are unresolved
 * and cannot qualify a trader. Missing source ids are unresolved individually.
 */
export function prepareRecords(records: readonly SourceRecord[]): SourceRecord[] {
  const groups = new Map<string, SourceRecord[]>();
  const order: string[] = [];
  records.forEach((record, index) => {
    const id = record.id.trim();
    const key = id || `\0missing:${index}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)?.push(record);
  });

  const prepared: SourceRecord[] = [];
  for (const key of order) {
    const group = groups.get(key) ?? [];
    if (key.startsWith("\0missing:")) {
      const record = group[0];
      if (!record) continue;
      prepared.push(
        markUnresolved(
          { ...record, id: `unresolved-missing-id-${prepared.length}` },
          "The source id is missing. The record is not counted.",
        ),
      );
      continue;
    }
    const first = group[0];
    if (!first) continue;
    if (group.every((item) => equivalentEvidence(item, first))) {
      prepared.push(first);
      continue;
    }
    prepared.push(
      markUnresolved(first, "Provider rows share this source id but disagree. Neither version is counted."),
    );
  }
  return prepared;
}

function matchesClaim(record: SourceRecord, claim: ClaimQuery): boolean {
  return record.asset === claim.asset && record.direction === claim.direction;
}

function inReview(record: SourceRecord, claim: ClaimQuery): boolean {
  const published = publicationMs(record.publicationTime);
  if (published === null) return false;
  return published >= (publicationMs(claim.startTime) ?? Number.POSITIVE_INFINITY) && published <= (publicationMs(claim.reviewEndTime) ?? Number.NEGATIVE_INFINITY);
}

function withinCutoff(record: SourceRecord, claim: ClaimQuery): boolean {
  const published = publicationMs(record.publicationTime);
  const cutoff = publicationMs(claim.cutoffTime);
  if (published === null || cutoff === null) return false;
  return published <= cutoff;
}

/**
 * A record can qualify a trader only when every identity and time field is usable,
 * the classification is an explicit opening, and the publication sits inside [S, H].
 */
function eligibleBase(record: SourceRecord, claim: ClaimQuery, excludedIds: ReadonlySet<string>): boolean {
  return (
    !isExcluded(record, excludedIds) &&
    traderKey(record.traderId) !== null &&
    record.classification !== "unresolved" &&
    countsAsExplicitOpening(record.classification) &&
    publicationMs(record.publicationTime) !== null &&
    matchesClaim(record, claim) &&
    inReview(record, claim)
  );
}

/** Earliest eligible publication per trader, ordered by publication time. Independent of input order. */
function distinctFirsts(
  records: readonly SourceRecord[],
  claim: ClaimQuery,
  excludedIds: ReadonlySet<string>,
): SourceRecord[] {
  const ordered = records.filter((record) => eligibleBase(record, claim, excludedIds)).sort(byPublication);
  const seen = new Set<string>();
  const firsts: SourceRecord[] = [];
  for (const record of ordered) {
    const key = traderKey(record.traderId);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    firsts.push(record);
  }
  return firsts;
}

/**
 * Earliest publication time at which `requestedCount` distinct traders
 * have an explicit qualifying report inside the review window.
 * Publication time is used. Reported event time is ignored.
 * Tied timestamps stay on that shared instant. The result is not forced down to exactly K traders.
 */
export function earliestPublicationTime(
  records: readonly SourceRecord[],
  claim: ClaimQuery,
  excludedIds: ReadonlySet<string>,
): string | null {
  return distinctFirsts(records, claim, excludedIds)[claim.requestedCount - 1]?.publicationTime ?? null;
}

function observedAtCutoff(
  records: readonly SourceRecord[],
  claim: ClaimQuery,
  excludedIds: ReadonlySet<string>,
): { traderIds: string[]; recordIds: string[]; counted: CountedTrader[] } {
  const firsts = distinctFirsts(records, claim, excludedIds).filter((record) => withinCutoff(record, claim));
  const traderIds = firsts.map((record) => traderKey(record.traderId) ?? record.traderId);
  const counted = firsts.map((record) => ({
    traderId: traderKey(record.traderId) ?? record.traderId,
    recordId: record.id,
    publicationTime: record.publicationTime,
  }));
  const recordIds = records
    .filter((record) => eligibleBase(record, claim, excludedIds) && withinCutoff(record, claim))
    .sort(byPublication)
    .map((record) => record.id);
  return { traderIds, recordIds, counted };
}

function describe(input: {
  record: SourceRecord;
  claim: ClaimQuery;
  excluded: boolean;
  scored: boolean;
  counts: boolean;
  duplicate: boolean;
  earlierPublication: string | null;
}): { flags: EvidenceFlag[]; reason: string } {
  const meta = CLASSIFICATION_META[input.record.classification] ?? {
    label: "Unresolved classification",
    flagId: "unresolved_record" as const,
    flagLabel: "Unresolved classification",
  };
  const flags: EvidenceFlag[] = [{ id: meta.flagId, label: meta.flagLabel }];
  if (input.record.classification === "retrospective_explicit_opening") {
    /* flag already retrospective */
  }
  if (input.duplicate) {
    flags.push({ id: "duplicate_trader_contribution", label: "Already counted" });
  }
  if (input.excluded) flags.push({ id: "excluded", label: "Excluded source" });
  if (!inReview(input.record, input.claim)) flags.push({ id: "outside_review", label: "Outside review" });
  else if (!withinCutoff(input.record, input.claim)) flags.push({ id: "outside_cutoff", label: "After cutoff" });
  if (!input.scored) flags.push({ id: "not_scored", label: "Not scored" });

  const published = formatIsoUtc(input.record.publicationTime);
  const event =
    input.record.reportedEventTime === null
      ? "Reported event time is unknown."
      : `Reported event time is ${formatIsoUtc(input.record.reportedEventTime)}.`;

  if (!input.scored) {
    return {
      flags,
      reason: `Not scored. ${meta.label} published at ${published}. ${event} Coverage is incomplete or the claim is invalid, so this record is not used for a definitive count or cutoff.`,
    };
  }

  if (input.excluded) {
    return {
      flags,
      reason: `Excluded in this session. ${meta.label} published at ${published} is not used. Excluding one report does not remove the trader if another qualifying report remains. ${event}`,
    };
  }

  if (publicationMs(input.record.publicationTime) === null) {
    flags.push({ id: "invalid_timestamp", label: "Invalid timestamp" });
    return {
      flags,
      reason: "Not included. The publication timestamp is missing or invalid, so the record cannot be placed on the review clock.",
    };
  }

  if (traderKey(input.record.traderId) === null) {
    flags.push({ id: "unresolved_trader", label: "Unresolved trader" });
    return {
      flags,
      reason: "Not included. The trader identity is missing or unresolved, so the record cannot add a distinct trader.",
    };
  }

  if (input.record.classification === "unresolved" || !CLASSIFICATION_META[input.record.classification]) {
    flags.push({ id: "unresolved_record", label: "Unresolved record" });
    return {
      flags,
      reason: "Not included. Conflicting or incomplete provider identity is not treated as an explicit opening.",
    };
  }

  if (!matchesClaim(input.record, input.claim)) {
    return {
      flags,
      reason: `Not included. This ${input.record.asset} ${input.record.direction} record does not match the claim (${input.claim.asset} ${input.claim.direction}).`,
    };
  }

  if (!countsAsExplicitOpening(input.record.classification)) {
    return {
      flags,
      reason: `Not included. ${meta.label}. This classification is not an explicit opening, so it cannot add a trader. ${event}`,
    };
  }

  if (!inReview(input.record, input.claim)) {
    return {
      flags,
      reason: `Not included. ${meta.label} published at ${published}, outside the review window. ${event}`,
    };
  }

  if (!withinCutoff(input.record, input.claim)) {
    const retrospective =
      input.record.classification === "retrospective_explicit_opening"
        ? ` Only the publication time can support a cutoff. ${event}`
        : ` ${event}`;
    return {
      flags,
      reason: `Not included for this cutoff. ${meta.label} published at ${published}, after ${formatIsoUtc(input.claim.cutoffTime)}. A later disclosure does not support an earlier cutoff.${retrospective}`,
    };
  }

  if (input.duplicate && input.earlierPublication) {
    return {
      flags,
      reason: `Already counted. Eligible report for trader ${input.record.traderId}, published at ${published}. It does not add another distinct trader id. An earlier qualifying report was published at ${formatIsoUtc(input.earlierPublication)}. If that earlier report is excluded, this one can still carry the trader. ${event}`,
    };
  }

  const retrospectiveNote =
    input.record.classification === "retrospective_explicit_opening"
      ? ` Counted at publication time, not at the reported event time. ${event}`
      : ` ${event}`;

  return {
    flags,
    reason: `Included. ${meta.label} published at ${published}. First report that counts for trader ${input.record.traderId}.${retrospectiveNote}`,
  };
}

function annotate(input: {
  records: readonly SourceRecord[];
  claim: ClaimQuery;
  excludedIds: ReadonlySet<string>;
  scored: boolean;
}): EvidenceAnnotation[] {
  const firstRecordByTrader = new Map<string, SourceRecord>();
  if (input.scored) {
    const ordered = input.records
      .filter((record) => eligibleBase(record, input.claim, input.excludedIds) && withinCutoff(record, input.claim))
      .sort(byPublication);
    for (const record of ordered) {
      const key = traderKey(record.traderId);
      if (key && !firstRecordByTrader.has(key)) firstRecordByTrader.set(key, record);
    }
  }

  return [...input.records].sort(byPublication).map((record) => {
    const excluded = isExcluded(record, input.excludedIds);
    const key = traderKey(record.traderId);
    const qualifying =
      input.scored &&
      !excluded &&
      key !== null &&
      matchesClaim(record, input.claim) &&
      countsAsExplicitOpening(record.classification) &&
      inReview(record, input.claim) &&
      withinCutoff(record, input.claim);
    const first = key ? (firstRecordByTrader.get(key) ?? null) : null;
    const counts = qualifying && first?.id === record.id;
    const duplicate = qualifying && first !== null && first.id !== record.id;
    const { flags, reason } = describe({
      record,
      claim: input.claim,
      excluded,
      scored: input.scored,
      counts,
      duplicate,
      earlierPublication: duplicate ? first.publicationTime : null,
    });
    return {
      recordId: record.id,
      sourceGroupId: record.sourceGroupId ?? record.id,
      traderId: record.traderId,
      asset: record.asset,
      direction: record.direction,
      classification: record.classification,
      publicationTime: record.publicationTime,
      reportedEventTime: record.reportedEventTime,
      fictional: record.fictional,
      sourceUrl: null,
      limitations: record.limitations,
      excluded,
      matchesClaim: matchesClaim(record, input.claim),
      inReviewWindow: inReview(record, input.claim),
      withinCutoff: withinCutoff(record, input.claim),
      countsTowardDistinct: counts,
      flags,
      reason,
    };
  });
}

function unscoredEvidence(records: readonly SourceRecord[], excludedIds: ReadonlySet<string>): EvidenceAnnotation[] {
  return [...records].sort(byPublication).map((record) => ({
    recordId: record.id,
    sourceGroupId: record.sourceGroupId ?? record.id,
    traderId: record.traderId,
    asset: record.asset,
    direction: record.direction,
    classification: record.classification,
    publicationTime: record.publicationTime,
    reportedEventTime: record.reportedEventTime,
    fictional: record.fictional,
    sourceUrl: null,
    limitations: record.limitations,
    excluded: isExcluded(record, excludedIds),
    matchesClaim: false,
    inReviewWindow: false,
    withinCutoff: false,
    countsTowardDistinct: false,
    flags: [
      {
        id: (CLASSIFICATION_META[record.classification]?.flagId ?? "unresolved_record"),
        label: CLASSIFICATION_META[record.classification]?.flagLabel ?? "Unresolved classification",
      },
      { id: "not_scored", label: "Not scored" },
    ],
    reason: "Not scored. The claim is invalid, so records are listed but not evaluated.",
  }));
}

function scopeText(coverage: CoverageDeclaration): string {
  return coverage.mode === "fixture"
    ? "Within the demo fixture. These rows are fictional and are not Centaur records."
    : "Within the currently reviewed Centaur records. This does not reconstruct what every historical observer knew, and it is not a brokerage execution.";
}

function toCounted(records: readonly SourceRecord[]): CountedTrader[] {
  return records.map((record) => ({
    traderId: traderKey(record.traderId) ?? record.traderId,
    recordId: record.id,
    publicationTime: record.publicationTime,
  }));
}

function emptyExplanation(scope: string, coverageLimitation: string | null): AnalysisExplanation {
  return {
    countedTraders: [],
    accumulation: [],
    thresholdRecordId: null,
    thresholdPublicationTime: null,
    tradersSharingThresholdTime: 0,
    thresholdExceededByTie: false,
    scope,
    coverageLimitation,
  };
}

function thresholdExplanation(
  records: readonly SourceRecord[],
  claim: ClaimQuery,
  excluded: ReadonlySet<string>,
  counted: readonly CountedTrader[],
  coverage: CoverageDeclaration,
  limitation: string | null,
): AnalysisExplanation {
  const firsts = distinctFirsts(records, claim, excluded);
  const threshold = firsts[claim.requestedCount - 1] ?? null;
  if (!threshold) {
    return {
      countedTraders: counted,
      accumulation: toCounted(firsts),
      thresholdRecordId: null,
      thresholdPublicationTime: null,
      tradersSharingThresholdTime: 0,
      thresholdExceededByTie: false,
      scope: scopeText(coverage),
      coverageLimitation: limitation,
    };
  }
  const sharing = firsts.filter((record) => sameInstant(record.publicationTime, threshold.publicationTime)).length;
  const atOrBefore = firsts.filter((record) => {
    const published = publicationMs(record.publicationTime);
    const mark = publicationMs(threshold.publicationTime);
    return published !== null && mark !== null && published <= mark;
  }).length;
  return {
    countedTraders: counted,
    accumulation: toCounted(firsts),
    thresholdRecordId: threshold.id,
    thresholdPublicationTime: threshold.publicationTime,
    tradersSharingThresholdTime: sharing,
    thresholdExceededByTie: atOrBefore > claim.requestedCount,
    scope: scopeText(coverage),
    coverageLimitation: limitation,
  };
}

export function analyzeDraft(input: {
  draft: ClaimDraft;
  records: readonly SourceRecord[];
  excludedIds: readonly string[];
  coverage: CoverageDeclaration;
}): AnalysisResult {
  const records = prepareRecords(input.records);
  const excluded = new Set(input.excludedIds);
  const { issues, claim } = validateDraft(input.draft);
  const issueMessages = issues.map(issueMessage);

  if (!claim) {
    return {
      status: "invalid_claim",
      issues,
      issueMessages,
      requestedCount: parseCount(input.draft.countRaw),
      observedDistinctCount: null,
      countIsLowerBound: false,
      qualifyingTraderIds: [],
      qualifyingRecordIds: [],
      earliestSupportedTime: null,
      earliestWithheld: true,
      earliestWithheldReason: "No cutoff correction is calculated while the claim is invalid.",
      unreachableThreshold: false,
      coverage: { complete: false, reasons: ["The claim is invalid, so coverage was not assessed."] },
      evidence: unscoredEvidence(records, excluded),
      claim: null,
      explanation: emptyExplanation("No analytical conclusion is drawn while the claim is invalid.", null),
    };
  }

  const coverage = assessCoverage(claim, input.coverage);
  if (!coverage.complete) {
    const inHandLowerBound =
      input.coverage.mode === "centaur" &&
      Boolean(input.coverage.withheldAssets?.[claim.asset]) &&
      input.coverage.directions.includes(claim.direction) &&
      compareIso(claim.startTime, input.coverage.windowStart) >= 0 &&
      compareIso(claim.reviewEndTime, input.coverage.windowEnd) <= 0;
    if (inHandLowerBound) {
      const observed = observedAtCutoff(records, claim, excluded);
      return {
        status: "incomplete_coverage",
        issues,
        issueMessages,
        requestedCount: claim.requestedCount,
        observedDistinctCount: observed.traderIds.length,
        countIsLowerBound: true,
        qualifyingTraderIds: observed.traderIds,
        qualifyingRecordIds: observed.recordIds,
        earliestSupportedTime: null,
        earliestWithheld: true,
        earliestWithheldReason:
          "The in-hand count is a lower bound within the currently reviewed records. Earliest time and a definitive verdict are withheld because retrieval is incomplete. Reaching the requested threshold in these pages is not exhaustive coverage. A count of zero is not a conclusive negative result.",
        unreachableThreshold: false,
        coverage,
        evidence: annotate({ records, claim, excludedIds: excluded, scored: true }),
        claim,
        explanation: {
          ...emptyExplanation(
            `${scopeText(input.coverage)} The in-hand count is a lower bound, not exhaustive coverage. A count of zero is not a conclusive negative result.`,
            coverage.reasons.join(" "),
          ),
          countedTraders: observed.counted,
          accumulation: observed.counted,
        },
      };
    }
    return {
      status: "incomplete_coverage",
      issues,
      issueMessages,
      requestedCount: claim.requestedCount,
      observedDistinctCount: null,
      countIsLowerBound: false,
      qualifyingTraderIds: [],
      qualifyingRecordIds: [],
      earliestSupportedTime: null,
      earliestWithheld: true,
      earliestWithheldReason:
        "A definitive earliest time is withheld because coverage is incomplete. Missing coverage is not treated as an unsupported claim.",
      unreachableThreshold: false,
      coverage,
      evidence: annotate({ records, claim, excludedIds: excluded, scored: false }),
      claim,
      explanation: emptyExplanation(scopeText(input.coverage), coverage.reasons.join(" ")),
    };
  }

  const observed = observedAtCutoff(records, claim, excluded);
  const earliest = earliestPublicationTime(records, claim, excluded);
  const observedDistinctCount = observed.traderIds.length;

  let status: EvidenceStatus;
  if (observedDistinctCount === 0) status = "no_qualifying_records";
  else if (observedDistinctCount >= claim.requestedCount) status = "supported";
  else status = "insufficient";

  return {
    status,
    issues,
    issueMessages,
    requestedCount: claim.requestedCount,
    observedDistinctCount,
    countIsLowerBound: false,
    qualifyingTraderIds: observed.traderIds,
    qualifyingRecordIds: observed.recordIds,
    earliestSupportedTime: earliest,
    earliestWithheld: false,
    earliestWithheldReason: null,
    unreachableThreshold: earliest === null,
    coverage,
    evidence: annotate({ records, claim, excludedIds: excluded, scored: true }),
    claim,
    explanation: thresholdExplanation(records, claim, excluded, observed.counted, input.coverage, null),
  };
}

/**
 * Apply a keep-count correction without truncating a sub-minute publication instant.
 * Minute-aligned instants on the claim's UTC date stay on the HH:MM clock.
 * Any other instant promotes the draft to absolute UTC so the cutoff includes that publication.
 */
export function draftWithCutoff(draft: ClaimDraft, cutoffIso: string): ClaimDraft {
  const parsed = Date.parse(cutoffIso);
  if (!Number.isFinite(parsed)) return draft;
  const canonical = new Date(parsed).toISOString();
  if (draft.startIso && draft.reviewEndIso) {
    return { ...draft, cutoffIso: canonical };
  }
  const session = draft.sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(draft.sessionDate) ? draft.sessionDate : FIXTURE_DATE;
  if (isExactUtcMinute(canonical) && utcDate(canonical) === session) {
    const cutoff = isoToHm(canonical);
    if (!cutoff) return draft;
    return { ...draft, cutoff, startIso: undefined, cutoffIso: undefined, reviewEndIso: undefined };
  }
  const { claim } = validateDraft(draft);
  if (!claim) return draft;
  return {
    ...draft,
    startIso: claim.startTime,
    cutoffIso: canonical,
    reviewEndIso: claim.reviewEndTime,
  };
}

export type CorrectionProposal = {
  keepTime: {
    available: boolean;
    nextCount: number | null;
    message: string;
  };
  keepCount: {
    available: boolean;
    nextCutoff: string | null;
    message: string;
  };
};

export function proposeCorrections(result: AnalysisResult): CorrectionProposal {
  if (result.status === "invalid_claim") {
    return {
      keepTime: { available: false, nextCount: null, message: "Fix the claim before correcting it." },
      keepCount: { available: false, nextCutoff: null, message: "Fix the claim before correcting it." },
    };
  }
  if (result.status === "incomplete_coverage" || result.earliestWithheld) {
    const message =
      result.earliestWithheldReason ??
      "Definitive corrections are withheld because coverage is incomplete.";
    return {
      keepTime: { available: false, nextCount: null, message },
      keepCount: { available: false, nextCutoff: null, message },
    };
  }

  const observed = result.observedDistinctCount ?? 0;
  const keepTime =
    observed > 0
      ? {
          available: true,
          nextCount: observed,
          message: `The cutoff stays put. ${observed} distinct qualifying ${observed === 1 ? "trader was" : "traders were"} published by then.`,
        }
      : {
          available: false,
          nextCount: null,
          message:
            "No qualifying traders were published by this cutoff, so the count cannot be corrected to a positive number.",
        };

  const tie =
    result.explanation.thresholdExceededByTie && result.requestedCount !== null
      ? ` Other qualifying traders share that publication time, so the reviewed count at the corrected cutoff can exceed ${result.requestedCount}. The claim stays “at least ${result.requestedCount},” not exactly ${result.requestedCount}.`
      : "";

  const keepCount = result.earliestSupportedTime
    ? {
        available: true,
        nextCutoff: result.earliestSupportedTime,
        message: `The requested count stays put. The earliest supporting publication in the review is ${formatIsoUtc(result.earliestSupportedTime)}.${tie}`,
      }
    : {
        available: false,
        nextCutoff: null,
        message: "No supported correction time can be determined within the reviewed records.",
      };

  return { keepTime, keepCount };
}

export function claimSentence(draft: ClaimDraft): string {
  const count = draft.countRaw.trim() || "—";
  const asset = draft.asset || "—";
  const direction = draft.direction === "short" ? "short" : draft.direction === "long" ? "long" : "—";
  const start = draft.startIso ? formatIsoUtc(draft.startIso) : isHm(draft.start) ? `${draft.start} UTC` : "—";
  const cutoff = draft.cutoffIso ? formatIsoUtc(draft.cutoffIso) : isHm(draft.cutoff) ? `${draft.cutoff} UTC` : "—";
  return `Since ${start}, at least ${count} tracked traders had reported opening ${asset} ${direction} positions by ${cutoff}.`;
}

/** Readable research question. Not a second claim and not a scored result. */
export function researchQuestion(draft: ClaimDraft): string {
  const asset = draft.asset.trim() || "the selected asset";
  const direction = draft.direction === "short" ? "shorts" : "longs";
  const count = draft.countRaw.trim();
  if (/^[1-9]\d*$/.test(count)) {
    return `Did at least ${count} tracked traders report opening ${asset} ${direction} by this cutoff?`;
  }
  return `How many tracked traders had reported opening ${asset} ${direction} by the selected cutoff?`;
}
