import { createServerFn } from "@tanstack/react-start";
import type { DeploymentReport } from "../../domain/deployment-report.ts";

/** Read-only release metadata. Verification runs only during deployment. */
export const getDeploymentReport = createServerFn({ method: "POST" })
  .validator(() => null)
  .handler(async (): Promise<DeploymentReport> => {
    const { env, isMultiInstanceHost } = await import("../env.server.ts");
    const { RELEASE_ID } = await import("../release.ts");
    const { readQuotaReadiness } = await import("./quota-readiness.ts");
    const readiness = await readQuotaReadiness(RELEASE_ID);
    return {
      releaseId: RELEASE_ID,
      environment:
        env("VERCEL_ENV") === "production"
          ? "Production"
          : env("VERCEL_ENV") === "preview"
            ? "Preview"
            : isMultiInstanceHost()
              ? "Hosted"
              : "Local",
      credential: env("CENTAUR_API_KEY") ? "present" : "absent",
      hosted: isMultiInstanceHost(),
      database: readiness.database,
      publicLive: env("CENTAUR_ALLOW_PUBLIC_LIVE") === "1" ? "enabled" : "disabled",
      enforcement: readiness.enforcement,
    };
  });
