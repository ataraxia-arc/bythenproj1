export function env(key: string): string | undefined {
  const v = process.env[key]?.trim();
  return v || undefined;
}

/**
 * Workspace preview vs the Grok deployer. The deployer writes GROK_PROJECT_ID
 * on every publish; the sandbox preview never has it. Gate audience and
 * connector tokens still key off this predicate.
 */
export function isWorkspacePreview(): boolean {
  return !env("GROK_PROJECT_ID");
}

/**
 * A process that can scale past one instance. The Grok deployer sets
 * GROK_PROJECT_ID. A direct Vercel project does not, but it does set VERCEL.
 * Either one must use the shared Centaur budget. Local `npm run dev` sets neither.
 */
export function isMultiInstanceHost(): boolean {
  return Boolean(env("GROK_PROJECT_ID") || env("VERCEL") || env("VERCEL_ENV") || env("NODE_ENV") === "production");
}