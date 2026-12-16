/** Only local TCP or a Unix socket may use plaintext. pg URL SSL flags can otherwise override ssl. */
export function databaseConfig(url: string) {
  const parsed = new URL(url);
  const host = parsed.searchParams.get("host") ?? parsed.hostname;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(host) || host.startsWith("/");
  if (!local) {
    for (const key of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert", "uselibpqcompat"]) {
      parsed.searchParams.delete(key);
    }
  }
  return {
    connectionString: parsed.toString(),
    ssl: local ? undefined : { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 5000,
    query_timeout: 6500,
    max: 2,
  };
}
