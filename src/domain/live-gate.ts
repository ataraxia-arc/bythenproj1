/** What the server can say about live Centaur without calling it or revealing a secret. */
export type LiveGate = "unknown" | "ready" | "no-key" | "hosted-off" | "no-quota";

export function classifyLiveGate(input: {
  keyPresent: boolean;
  hosted: boolean;
  publicLive: boolean;
  quotaConfigured: boolean;
}): Exclude<LiveGate, "unknown"> {
  if (!input.keyPresent) return "no-key";
  if (input.hosted && !input.quotaConfigured) return "no-quota";
  if (input.hosted && !input.publicLive) return "hosted-off";
  return "ready";
}

export function liveGateMessage(gate: LiveGate): string {
  if (gate === "no-key") {
    return "This server has no Centaur credential. A live investigation will be refused.";
  }
  if (gate === "hosted-off") {
    return "Public live reads are turned off on this deployment. No Centaur request will be sent.";
  }
  if (gate === "no-quota") {
    return "Shared request limiting is not configured, so a hosted live read will be refused.";
  }
  if (gate === "ready") {
    return "A Centaur credential is present and the hosted quota gate is not blocking. Nothing is sent until you run the investigation.";
  }
  return "Live availability has not been checked. No Centaur request has been sent.";
}
