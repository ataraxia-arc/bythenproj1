import type { ProviderSnapshot } from "@/domain/types";

/** Process-local. A ready review can be reused briefly when the acquisition key matches. Failures are not cached. */
export function createReviewCache(ttlMs: number) {
  let cached: { at: number; key: string; snapshot: ProviderSnapshot } | null = null;
  let inflight: { key: string; promise: Promise<ProviderSnapshot> } | null = null;
  let generation = 0;

  return {
    async load(run: () => Promise<ProviderSnapshot>, now = Date.now(), key = ""): Promise<ProviderSnapshot> {
      if (cached && cached.key === key && cached.snapshot.state === "ready" && now >= cached.at && now - cached.at < ttlMs) {
        return cached.snapshot;
      }
      if (inflight && inflight.key === key) return inflight.promise;
      const ticket = generation;
      const tracked = !inflight;
      const pending = run()
        .then((snapshot) => {
          if (ticket === generation && snapshot.state === "ready") cached = { at: now, key, snapshot };
          return snapshot;
        })
        .finally(() => {
          if (inflight?.promise === pending) inflight = null;
        });
      if (tracked) inflight = { key, promise: pending };
      return pending;
    },
    reset(): void {
      generation += 1;
      cached = null;
      inflight = null;
    },
  };
}