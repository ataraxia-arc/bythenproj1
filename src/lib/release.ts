declare const __BYTHEN_RELEASE__: string | undefined;

/**
 * Commit prefix baked in by Vite at build and dev start.
 * The server function returns this same constant so a deployed process can be identified
 * without reading static asset hashes. It is not an environment variable.
 */
export const RELEASE_ID: string =
  typeof __BYTHEN_RELEASE__ === "string" && /^[0-9a-f]{12}$/.test(__BYTHEN_RELEASE__)
    ? __BYTHEN_RELEASE__
    : "unlabeled";
