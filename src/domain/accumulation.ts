import { compareIso } from "./time.ts";
import type { AnalysisResult, CountedTrader } from "./types.ts";

/** One step on the publication clock. Tied instants share a single count. */
export type AccumulationPoint = {
  publicationTime: string;
  count: number;
  records: readonly { recordId: string; traderId: string }[];
};

export type AccumulationSeries = {
  points: readonly AccumulationPoint[];
  /** True only when the engine established an earliest supporting publication. */
  thresholdMarked: boolean;
  /** True when the series is a lower bound or a withheld review, not a finished progression. */
  partial: boolean;
};

/**
 * Plot the engine's accumulation list. This does not decide who qualifies.
 * Traders who share a publication instant raise the count together.
 */
export function accumulationSeries(result: AnalysisResult): AccumulationSeries {
  const points: AccumulationPoint[] = [];
  let count = 0;
  for (const row of result.explanation.accumulation) {
    const last = points[points.length - 1];
    if (last && compareIso(last.publicationTime, row.publicationTime) === 0) {
      count += 1;
      points[points.length - 1] = {
        publicationTime: last.publicationTime,
        count,
        records: [...last.records, identity(row)],
      };
      continue;
    }
    count += 1;
    points.push({
      publicationTime: row.publicationTime,
      count,
      records: [identity(row)],
    });
  }
  const partial =
    result.countIsLowerBound || result.earliestWithheld || result.status === "incomplete_coverage" || result.status === "invalid_claim";
  return {
    points,
    thresholdMarked: !partial && result.earliestSupportedTime !== null,
    partial,
  };
}

function identity(row: CountedTrader): { recordId: string; traderId: string } {
  return { recordId: row.recordId, traderId: row.traderId };
}
