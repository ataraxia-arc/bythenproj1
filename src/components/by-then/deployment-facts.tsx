import { RELEASE_ID } from "@/lib/release";
import { useWorkspace } from "@/state/workspace-store";

export function DeploymentFacts() {
  const r = useWorkspace((s) => s.deploymentReport);
  if (!r) return <p>Server details unavailable.</p>;
  return (
    <dl className="facts" data-testid="deployment-report">
      <div>
        <dt>Release</dt>
        <dd>
          {r.releaseId}
          {r.releaseId !== RELEASE_ID ? " · reload needed" : ""}
        </dd>
      </div>
      <div>
        <dt>Environment</dt>
        <dd>{r.environment ?? (r.hosted ? "Hosted" : "Local")}</dd>
      </div>
      <div>
        <dt>Centaur access key</dt>
        <dd>{r.credential === "present" ? "Configured" : "Missing"}</dd>
      </div>
      <div>
        <dt>Quota database</dt>
        <dd>
          {
            {
              absent: "Missing",
              operational: "Connected",
              unreachable: "Unreachable",
              "no-table": "Schema missing",
            }[r.database]
          }
        </dd>
      </div>
      <div>
        <dt>Two-connection check</dt>
        <dd>{r.enforcement === "recorded" ? "Passed" : "Unverified"}</dd>
      </div>
      <div>
        <dt>Public access switch</dt>
        <dd>{r.publicLive === "enabled" ? "On" : "Off"}</dd>
      </div>
    </dl>
  );
}
