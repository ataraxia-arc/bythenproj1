import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function commitPrefix(value) {
  const text = String(value ?? "").trim();
  return /^[0-9a-f]{7,40}$/i.test(text) ? text.slice(0, 12).toLowerCase() : null;
}

/** Checked in so a publisher without git metadata still has a stable id. */
function stampedId() {
  try {
    const text = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "release-stamp.txt"),
      "utf8",
    );
    return /^[0-9a-f]{12}$/i.test(text.trim()) ? text.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Twelve hex characters naming this build. Not a secret. */
export function releaseId() {
  const fromEnv = commitPrefix(process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "");
  if (fromEnv) return fromEnv;
  try {
    const sha = execSync("git rev-parse HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const fromGit = commitPrefix(sha);
    if (fromGit) return fromGit;
  } catch {
    // The hosted build image has no repository metadata.
  }
  return stampedId() ?? "unlabeled";
}
