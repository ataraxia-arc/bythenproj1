/** Process-local sliding window. It does not coordinate across server instances. */

export function createUpstreamBudget(limit: number, windowMs: number) {
  const stamps: number[] = [];
  return {
    tryTake(now: number): boolean {
      const expiredAt = now - windowMs;
      while (stamps.length > 0 && stamps[0] <= expiredAt) stamps.shift();
      if (stamps.length >= limit) return false;
      stamps.push(now);
      return true;
    },
    reset(): void {
      stamps.length = 0;
    },
  };
}

/** One investigation is several Centaur calls. Six per process-hour stays far under a 1000-request key. */
export const LIVE_INVESTIGATIONS_PER_HOUR = 6;
export const LIVE_BUDGET_WINDOW_MS = 60 * 60 * 1000;

export const PUBLIC_LIVE_DISABLED_MESSAGE =
  "Live reads are disabled on this deployment. Open Data status for connection details.";

export const HOURLY_BUDGET_MESSAGE =
  "Live reads are paused on this server process because its hourly investigation budget is used.";

export const CONCURRENT_UPSTREAM_MESSAGE =
  "Another live read is already in progress on this server process.";
