import { proveSharedEnforcement } from "../src/lib/centaur/quota-enforcement.ts";
import { quotaDatabaseUrl } from "../src/lib/centaur/shared-quota.ts";
import { releaseId } from "./release-id.mjs";

const url = quotaDatabaseUrl();
const live = process.env.CENTAUR_ALLOW_PUBLIC_LIVE?.trim() === "1";
const release = releaseId();
if (live && (!url || !process.env.CENTAUR_API_KEY?.trim())) {
  console.error("[quota] Cannot enable live reads without both server secrets.");
  process.exit(1);
}
if (!url) {
  console.log("[quota] No shared database. Hosted reads are disabled.");
  process.exit(0);
}
const timer = setTimeout(() => {
  console.error("[quota] Proof timed out.");
  process.exit(1);
}, 35000);
try {
  await proveSharedEnforcement(url, release);
  console.log(
    `[quota] Verified ${release} on two PostgreSQL connections. Lease race, global and visitor limits passed.`,
  );
} catch {
  console.error(
    "[quota] Verification failed. Check schema, TLS and independent connection availability.",
  );
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
