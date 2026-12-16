/** What a server may say about itself. No connection strings, hosts, or credentials. */

export type DatabaseReadiness = "absent" | "unreachable" | "no-table" | "operational";
export type PublicLiveState = "disabled" | "enabled";
export type EnforcementRecord = "not-applicable" | "not-recorded" | "recorded";
export type CredentialState = "absent" | "present";

export type DeploymentReport = {
  environment?: "Production" | "Preview" | "Local" | "Hosted";
  releaseId: string;
  credential: CredentialState;
  hosted: boolean;
  database: DatabaseReadiness;
  publicLive: PublicLiveState;
  enforcement: EnforcementRecord;
};

export function enforcementRecordBucket(releaseId: string): string | null {
  if (!/^[0-9a-f]{12}$/.test(releaseId)) return null;
  return `zverify:record:${releaseId}`;
}

export function interpretEnforcement(value: unknown, releaseId: string): "recorded" | "not-recorded" {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return "not-recorded";
    }
  }
  if (!parsed || typeof parsed !== "object") return "not-recorded";
  const row = parsed as Record<string, unknown>;
  if (row.release !== releaseId) return "not-recorded";
  if (row.engine !== "postgres") return "not-recorded";
  if (row.admitted !== true || row.denied !== true || row.leased !== true) return "not-recorded";
  if (row.connections !== 2 || row.race !== true) return "not-recorded";
  return "recorded";
}

export function databaseSentence(state: DatabaseReadiness): string {
  if (state === "absent") return "No database is configured on this server.";
  if (state === "unreachable") return "A database is configured, but this server could not connect.";
  if (state === "no-table") return "The database connected, and the quota table is not there.";
  return "The database connected, and the quota table is present.";
}

export function credentialSentence(state: CredentialState): string {
  return state === "present" ? "A Centaur credential is present." : "No Centaur credential is present.";
}

export function publicLiveSentence(state: PublicLiveState): string {
  return state === "enabled" ? "Public live reads are enabled." : "Public live reads are disabled.";
}

export function enforcementSentence(state: EnforcementRecord): string {
  if (state === "recorded") return "Shared enforcement was recorded for this release on two database connections.";
  if (state === "not-recorded") return "Shared enforcement has not been recorded for this release.";
  return "Shared enforcement was not checked because the database is not operational.";
}

/** Whether the public-live flag may be turned on. Preview processes are never that evidence. */
export function enablementSentence(report: DeploymentReport): string {
  if (!report.hosted) {
    return "This process is not a hosted deployment. Its database line is not evidence about the public server.";
  }
  if (report.credential !== "present") return "Public live cannot be enabled until a credential is present.";
  if (report.database !== "operational") return "Public live cannot be enabled until the quota table is operational.";
  if (report.enforcement !== "recorded") {
    return "Public live cannot be enabled until shared enforcement is recorded for this release.";
  }
  if (report.publicLive === "enabled") {
    return "Public live is enabled on a server whose quota table and recorded enforcement are in place.";
  }
  return "The credential, quota table, and recorded enforcement are in place. Public live is still disabled.";
}
