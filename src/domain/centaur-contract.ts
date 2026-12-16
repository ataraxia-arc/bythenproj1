import type { Direction, EventClassification, SourceRecord } from "./types.ts";

/**
 * Normalization boundary for the Centaur feed.
 *
 * Names below are from the public OpenAPI document
 * `https://api.centaur.io/v2/openapi.json` (OpenAPI 3.1.0, API version 2.0.0),
 * read on 2026-12-16 without an API key. Nothing in this file was observed in an
 * authorized response. Callers must not label contract-shaped samples as live data.
 */

export type RetrievalCoverage =
  | "COMPLETE_REVIEW"
  | "PARTIAL_REVIEW"
  | "EMPTY_REVIEW"
  | "UNAVAILABLE"
  | "INVALID_QUERY"
  | "PROVIDER_ERROR";

export type CentaurEventType = "open" | "close" | "increase" | "decrease";

/** The feed fields By Then would need. Null means the payload omitted a required value. */
export type DocumentedFeedEvent = {
  type: CentaurEventType | null;
  assumed: boolean | null;
  retrospective: boolean | null;
  direction: "long" | "short" | null;
  traderId: number | null;
};

export type QualificationDecision = {
  qualifying: boolean;
  classification: EventClassification | "unclassifiable";
  reason: string;
};

/**
 * Feed groups carry `writtenAt`, documented as the source-message post time.
 * `timeOfEvent` is documented on feed events as the time a price was requested,
 * and on GET /v2/events as the ordering timestamp. It is not used as publication time.
 */
export function publicationTimeFromFeedGroup(writtenAt: string | null | undefined): string | null {
  if (
    !writtenAt ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(writtenAt)
  )
    return null;
  const day = writtenAt.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
    return null;
  const ms = Date.parse(writtenAt);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function interpretFeedEvent(event: DocumentedFeedEvent): QualificationDecision {
  if (
    event.type === null ||
    event.assumed === null ||
    event.retrospective === null ||
    event.direction === null ||
    event.traderId === null
  ) {
    return {
      qualifying: false,
      classification: "unclassifiable",
      reason:
        "A required identity or classification field is missing. The event is excluded from the strict count.",
    };
  }
  if (event.type === "close") {
    return {
      qualifying: false,
      classification: "position_closure",
      reason: "A position closure is not a reported opening.",
    };
  }
  if (event.type === "decrease") {
    return {
      qualifying: false,
      classification: "position_reduction",
      reason: "A position reduction is not a reported opening.",
    };
  }
  if (event.type === "increase") {
    return {
      qualifying: false,
      classification: "position_increase",
      reason: "A position increase is not an explicit opening.",
    };
  }
  if (event.assumed) {
    return {
      qualifying: false,
      classification: "inferred_opening",
      reason: "assumed is true, so this opening was inferred rather than explicitly reported.",
    };
  }
  if (event.retrospective) {
    return {
      qualifying: true,
      classification: "retrospective_explicit_opening",
      reason:
        "Explicit opening marked retrospective. Count it only at the source-message publication time.",
    };
  }
  return {
    qualifying: true,
    classification: "explicit_opening",
    reason: "Explicit reported opening. assumed is false and retrospective is false.",
  };
}

export function interpretFeedView(): QualificationDecision {
  return {
    qualifying: false,
    classification: "directional_opinion",
    reason: "A trade view is a directional opinion, not an explicit opening.",
  };
}

const STORED: ReadonlySet<string> = new Set([
  "explicit_opening",
  "second_qualifying_report",
  "directional_opinion",
  "inferred_opening",
  "position_increase",
  "position_reduction",
  "position_closure",
  "retrospective_explicit_opening",
  "unresolved",
]);

function sameInstant(a: string, b: string): boolean {
  const left = Date.parse(a);
  const right = Date.parse(b);
  return Number.isFinite(left) && left === right;
}

function equivalentRecord(a: SourceRecord, b: SourceRecord): boolean {
  return (
    a.traderId === b.traderId &&
    a.sourceGroupId === b.sourceGroupId &&
    a.asset === b.asset &&
    a.direction === b.direction &&
    a.classification === b.classification &&
    sameInstant(a.publicationTime, b.publicationTime)
  );
}

function unresolvedCopy(record: SourceRecord, note: string): SourceRecord {
  return {
    ...record,
    classification: "unresolved",
    limitations: record.limitations.includes(note)
      ? record.limitations
      : [...record.limitations, note],
  };
}

/**
 * Keep one row per source id.
 * An exact repeat (overlapping pages) is ignored.
 * A conflicting repeat is unresolved and counts as unclassifiable so coverage stays partial.
 */
function putRecord(
  records: SourceRecord[],
  seen: Set<string>,
  next: SourceRecord,
  unclassifiable: { count: number },
): void {
  if (!seen.has(next.id)) {
    seen.add(next.id);
    records.push(next);
    return;
  }
  const index = records.findIndex((row) => row.id === next.id);
  const prior = records[index];
  if (prior && equivalentRecord(prior, next)) return;
  unclassifiable.count += 1;
  if (index >= 0) {
    records[index] = unresolvedCopy(
      prior ?? next,
      "Repeated provider rows share this source id but disagree. Neither version is counted.",
    );
  }
}

function isStoredClassification(value: string): value is EventClassification {
  return STORED.has(value);
}

export type FeedNormalization = {
  records: SourceRecord[];
  unclassifiable: number;
  ignoredNonOpenings: number;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function asBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asDirection(value: unknown): Direction | null {
  return value === "long" || value === "short" ? value : null;
}

/**
 * Turn documented feed groups into internal records.
 * `source.text`, avatars, and source URLs are never copied.
 * Publication time is `writtenAt` only. `timeOfEvent` is not an eligibility clock.
 * This function does not claim the input was observed from a live call.
 */
export function normalizeTradeFeed(input: {
  assetId: number;
  assetSymbol: string;
  groups: unknown;
}): FeedNormalization {
  const groups = Array.isArray(input.groups) ? input.groups : null;
  if (!groups) return { records: [], unclassifiable: 1, ignoredNonOpenings: 0 };

  const records: SourceRecord[] = [];
  const seen = new Set<string>();
  let unclassifiable = 0;
  const ignoredNonOpenings = 0;

  for (const groupValue of groups) {
    const group = asObject(groupValue);
    const groupId = group ? asString(group.id) : null;
    const writtenAt = group ? publicationTimeFromFeedGroup(asString(group.writtenAt)) : null;
    const trader = group ? asObject(group.trader) : null;
    const groupTraderId = trader ? asInt(trader.id) : null;
    if (!group || !groupId || !writtenAt || groupTraderId === null) {
      unclassifiable += 1;
      continue;
    }

    const events = Array.isArray(group.events) ? group.events : [];
    if (
      !Array.isArray(group.events) ||
      (events.length === 0 && !(Array.isArray(group.views) && group.views.length))
    ) {
      unclassifiable += 1;
    }
    for (const eventValue of events) {
      const event = asObject(eventValue);
      const eventId = event ? asInt(event.id) : null;
      const traderId = event ? asInt(event.traderId) : null;
      const assetId = event ? asInt(event.assetId) : null;
      const direction = event ? asDirection(event.direction) : null;
      const type = event ? asString(event.type) : null;
      const assumed = event ? asBool(event.assumed) : null;
      const retrospective = event ? asBool(event.retrospective) : null;
      if (
        !event ||
        eventId === null ||
        traderId === null ||
        assetId === null ||
        assetId !== input.assetId ||
        direction === null ||
        type === null ||
        assumed === null ||
        retrospective === null
      ) {
        unclassifiable += 1;
        continue;
      }
      const id = `centaur-e-${eventId}`;
      const decision = interpretFeedEvent({
        type:
          type === "open" || type === "close" || type === "increase" || type === "decrease"
            ? type
            : null,
        assumed,
        retrospective,
        direction,
        traderId,
      });
      if (!isStoredClassification(decision.classification)) {
        unclassifiable += 1;
        continue;
      }
      const limitations = [
        "Centaur feed event. Not a brokerage execution.",
        "Publication clock is the source-message writtenAt value.",
        "timeOfEvent is the price-request time and is not used as a reported-open time.",
        decision.reason,
      ];
      const box = { count: unclassifiable };
      if (traderId !== groupTraderId) {
        box.count += 1;
        putRecord(
          records,
          seen,
          unresolvedCopy(
            {
              id,
              sourceGroupId: groupId,
              traderId: String(traderId),
              asset: input.assetSymbol,
              direction,
              classification: decision.classification,
              publicationTime: writtenAt,
              reportedEventTime: null,
              fictional: false,
              sourceUrl: null,
              limitations,
            },
            "The event trader id conflicts with the group trader id. Neither identity is trusted.",
          ),
          box,
        );
        unclassifiable = box.count;
        continue;
      }
      putRecord(
        records,
        seen,
        {
          id,
          sourceGroupId: groupId,
          traderId: String(traderId),
          asset: input.assetSymbol,
          direction,
          classification: decision.classification,
          publicationTime: writtenAt,
          reportedEventTime: null,
          fictional: false,
          sourceUrl: null,
          limitations,
        },
        box,
      );
      unclassifiable = box.count;
    }

    const views = Array.isArray(group.views) ? group.views : [];
    for (const viewValue of views) {
      const view = asObject(viewValue);
      const viewId = view ? asInt(view.id) : null;
      const traderId = view ? asInt(view.traderId) : null;
      const assetId = view ? asInt(view.assetId) : null;
      const direction = view ? asDirection(view.direction) : null;
      if (
        !view ||
        viewId === null ||
        traderId === null ||
        assetId === null ||
        assetId !== input.assetId ||
        direction === null
      ) {
        unclassifiable += 1;
        continue;
      }
      const id = `centaur-v-${viewId}`;
      const decision = interpretFeedView();
      const limitations = [
        "Centaur trade view. Not a brokerage execution.",
        "Publication clock is the source-message writtenAt value.",
        decision.reason,
      ];
      const box = { count: unclassifiable };
      const row: SourceRecord = {
        id,
        sourceGroupId: groupId,
        traderId: String(traderId),
        asset: input.assetSymbol,
        direction,
        classification: "directional_opinion",
        publicationTime: writtenAt,
        reportedEventTime: null,
        fictional: false,
        sourceUrl: null,
        limitations,
      };
      if (traderId !== groupTraderId) {
        box.count += 1;
        putRecord(
          records,
          seen,
          unresolvedCopy(
            row,
            "The view trader id conflicts with the group trader id. Neither identity is trusted.",
          ),
          box,
        );
      } else {
        putRecord(records, seen, row, box);
      }
      unclassifiable = box.count;
    }
  }

  return { records, unclassifiable, ignoredNonOpenings };
}

export type RetrievalCheck = {
  complete: boolean;
  reason: string | null;
};

/** A feed selection is complete only when the applied window, pages, and rows all held. */
export function assessFeedRetrieval(input: {
  requestedStart: string;
  requestedEnd: string;
  appliedStart: string | null;
  appliedEnd: string | null;
  hasMore: boolean;
  unclassifiable: number;
}): RetrievalCheck {
  if (
    !publicationTimeFromFeedGroup(input.appliedStart) ||
    !publicationTimeFromFeedGroup(input.appliedEnd) ||
    !input.appliedStart ||
    !input.appliedEnd
  ) {
    return { complete: false, reason: "The feed response did not include an applied time range." };
  }
  const requestedStart = Date.parse(input.requestedStart);
  const requestedEnd = Date.parse(input.requestedEnd);
  const appliedStart = Date.parse(input.appliedStart);
  const appliedEnd = Date.parse(input.appliedEnd);
  if ([requestedStart, requestedEnd, appliedStart, appliedEnd].some(Number.isNaN)) {
    return { complete: false, reason: "A feed time bound could not be parsed." };
  }
  if (appliedStart > requestedStart || appliedEnd < requestedEnd) {
    return {
      complete: false,
      reason: "The applied feed window is narrower than the requested review. Coverage is partial.",
    };
  }
  if (input.hasMore) {
    return {
      complete: false,
      reason: "Unread feed pages remain after the page budget. Coverage is partial.",
    };
  }
  if (input.unclassifiable > 0) {
    return {
      complete: false,
      reason: `${input.unclassifiable} feed rows were unclassifiable, so a definitive count is withheld.`,
    };
  }
  return { complete: true, reason: null };
}
