/** Development-only fault harness. Production builds must ignore `?verify=provider-error`. */
export function providerFaultEnabled(dev: boolean, search: string): boolean {
  if (!dev) return false;
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).get("verify") === "provider-error";
}

/** Development-only fixture. Production builds must ignore `?verify=engine`. */
export function engineFixtureEnabled(dev: boolean, search: string): boolean {
  if (!dev) return false;
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).get("verify") === "engine";
}
