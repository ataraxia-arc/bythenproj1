import { claimSentence } from "./analyze.ts";
import { formatIsoFull, formatIsoUtc } from "./time.ts";
import type { AnalysisResult, ClaimDraft } from "./types.ts";

export function resultNarrative(result: AnalysisResult): string {
  if (result.status === "supported") return "Supported within reviewed records.";
  if (result.status === "insufficient") {
    const count = result.observedDistinctCount ?? 0;
    const noun = count === 1 ? "trader was" : "traders were";
    return `Only ${count} qualifying ${noun} observed by this cutoff.`;
  }
  if (result.status === "no_qualifying_records") {
    const reviewed = result.evidence.filter((e) => e.asset === result.claim?.asset && e.direction === result.claim?.direction).length;
    if (reviewed > 0) {
      return `0 qualifying traders by cutoff · ${reviewed} records reviewed. Later publications do not support the earlier cutoff.`;
    }
    return "The review contains no publications for this position. Other trades may have occurred.";
  }
  if (result.status === "invalid_claim") {
    return "The claim is not valid yet. The entered values were not rewritten.";
  }
  if (result.countIsLowerBound) {
    const count = result.observedDistinctCount ?? 0;
    if (result.requestedCount !== null && count >= result.requestedCount) {
      return `At least ${count} qualifying traders were observed, but retrieval is incomplete. The earliest supporting publication cannot be established from this partial review.`;
    }
    return `At least ${count} qualifying traders were observed in the pages already read. Retrieval is incomplete, so this is not proof that the threshold was missed.`;
  }
  return "Coverage is incomplete. No definitive count is claimed, and missing records are not treated as an absence of trading.";
}

export function resultLead(result: AnalysisResult): { headline: string; support: string } {
  const requested = result.requestedCount;
  const observed = result.observedDistinctCount;
  const cutoff = result.claim ? formatIsoUtc(result.claim.cutoffTime) : "an unset cutoff";
  if (result.status === "invalid_claim" || observed === null || requested === null || !result.claim) {
    return {
      headline: "No scored count",
      support: "Fix the claim before treating a number as a result.",
    };
  }
  const figure = result.countIsLowerBound ? `at least ${observed}` : String(observed);
  const headline = `${figure} of ${requested} by ${cutoff}`;
  if (result.earliestWithheld || !result.earliestSupportedTime) {
    return {
      headline,
      support: `First support for ${requested}: not established in this review`,
    };
  }
  return {
    headline,
    support: `First support for ${requested}: ${formatIsoUtc(result.earliestSupportedTime)}`,
  };
}

/** One announcement so a cutoff move is heard even when the observed count stays put. */
export function resultAnnouncement(result: AnalysisResult): string {
  const lead = resultLead(result);
  return `${lead.headline}. ${lead.support}. ${resultNarrative(result)}`;
}

/** Dated claim line for the scored result. This is not a second scorer. */
export function scoredClaimLine(result: AnalysisResult): string | null {
  const claim = result.claim;
  if (!claim) return null;
  return `Since ${formatIsoFull(claim.startTime)}, at least ${claim.requestedCount} distinct tracked trader IDs had reported opening ${claim.asset} ${claim.direction} positions by ${formatIsoFull(claim.cutoffTime)}.`;
}

/** Copied is true only while the clipboard text still matches the current conclusion. */
export function copyAcknowledgement(current: string, lastCopied: string | null): "idle" | "copied" {
  return lastCopied !== null && lastCopied === current ? "copied" : "idle";
}

export function buildShareText(input: {
  draft: ClaimDraft;
  analysis: AnalysisResult | null;
  origin: "fictional-fixture" | "centaur" | null;
  excludedCount: number;
  excludedIds?: readonly string[];
  retrievedAt: string | null;
}): string {
  const lines = [
    "By Then — qualified session conclusion",
    "Not a universal market fact. Not a trading signal or financial advice.",
    "",
    `Claim: ${claimSentence(input.draft)}`,
  ];
  if (input.origin === "fictional-fixture") {
    lines.push("Data: fictional demonstration. These traders and events are not Centaur records.");
  } else if (input.origin === "centaur") {
    lines.push(
      "Data: Centaur-powered analysis of the retrieved feed only. Original posts, source text, and source URLs are not included.",
    );
  } else {
    lines.push("Data: no review is loaded.");
  }
  if (!input.analysis || !input.analysis.claim) {
    lines.push("No observed count is included because this claim has not been scored.");
    return lines.join("\n");
  }
  const analysis = input.analysis;
  const claim = analysis.claim;
  if (!claim) return lines.join("\n");
  lines.push(`Review: ${formatIsoFull(claim.startTime)} to ${formatIsoFull(claim.reviewEndTime)}`);
  lines.push(`Cutoff: ${formatIsoFull(claim.cutoffTime)}`);
  lines.push(`Requested distinct traders: ${analysis.requestedCount ?? "—"}`);
  if (analysis.observedDistinctCount === null) {
    lines.push("Observed qualifying traders: withheld");
  } else if (analysis.countIsLowerBound) {
    lines.push(`Observed qualifying traders: at least ${analysis.observedDistinctCount} (lower bound)`);
  } else {
    lines.push(`Observed qualifying traders: ${analysis.observedDistinctCount}`);
  }
  if (analysis.earliestWithheld || !analysis.earliestSupportedTime) {
    lines.push("Earliest publication that reaches the requested count: withheld or not reached in this review.");
  } else {
    lines.push(
      `Earliest publication that reaches the requested count: ${formatIsoFull(analysis.earliestSupportedTime)}`,
    );
  }
  lines.push(`Result: ${resultNarrative(analysis)}`);
  lines.push(`Manual exclusions in this session: ${input.excludedCount}. Exclusions are a sensitivity check, not a provider correction.`);
  if (input.excludedIds && input.excludedIds.length > 0) {
    lines.push(
      `Excluded source groups: ${input.excludedIds.join(", ")}. These ids belong to this review. They are not links to original posts.`,
    );
  }
  if (input.retrievedAt) lines.push(`Retrieved: ${formatIsoFull(input.retrievedAt)}`);
  if (input.origin === "centaur") {
    lines.push("A complete feed read is still not observation of the whole market. Publication times do not verify historical visibility or execution.");
  }
  return lines.join("\n");
}
