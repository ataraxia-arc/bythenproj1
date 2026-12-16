import { createServerFn } from "@tanstack/react-start";
import type { ProviderSnapshot } from "@/domain/types";

export type LiveReviewInput = {
  start?: string;
  end?: string;
};

function readPlan(input: unknown): LiveReviewInput {
  if (!input || typeof input !== "object") return {};
  const row = input as Record<string, unknown>;
  const start = typeof row.start === "string" && row.start.length <= 40 ? row.start : undefined;
  const end = typeof row.end === "string" && row.end.length <= 40 ? row.end : undefined;
  return { start, end };
}

export const getLiveSnapshot = createServerFn({ method: "POST" })
  .validator((input: unknown) => readPlan(input))
  .handler(async ({ data }): Promise<ProviderSnapshot> => {
    const { loadAuthorizedReview } = await import("./client.server.ts");
    if (data.start && data.end) return loadAuthorizedReview({ start: data.start, end: data.end });
    return { state: "error", mode: "live", message: "Both UTC review bounds are required." };
  });
