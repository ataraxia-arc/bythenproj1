// Test-only Node preload. Intercept the provider boundary before any outbound connection.
if (process.env.VERCEL || process.env.CENTAUR_API_KEY !== "local-simulation")
  throw new Error("Local QA only");
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith("https://api.centaur.io/")) return fetchOriginal(url, init);
  const u = new URL(url);
  if (
    new Headers(init.headers).get("x-api-key") !== "local-simulation" ||
    init.redirect !== "error"
  )
    throw new Error("Invalid test transport");
  const q = u.searchParams;
  const result = (results, meta = { hasMore: false }) =>
    Response.json({ success: true, data: { results, meta } });
  const assets = ["BTC", "ETH", "SOL"];
  if (u.pathname === "/v2/assets") {
    const symbol = q.get("assetRefs");
    await new Promise((r) => setTimeout(r, 160));
    return result([{ id: assets.indexOf(symbol) + 1, symbol, slug: symbol.toLowerCase() }]);
  }
  if (u.pathname !== "/v2/feed") throw new Error("Unexpected route");
  const assetId = Number(q.get("assetIds"));
  const startTime = q.get("startTime"),
    endTime = q.get("endTime");
  if (Date.parse(endTime) - Date.parse(startTime) === 86400000)
    return Response.json(
      { error: "PRIVATE_TEXT" },
      { status: 429, headers: { "Retry-After": "9" } },
    );
  const meta = { appliedTimeRange: { startTime, endTime }, hasMore: false, nextCursor: null };
  if (assetId === 3) return result([], meta);
  function row(id, traderId, fraction, type = "open", extra = {}) {
    const writtenAt = new Date(
      Date.parse(startTime) + (Date.parse(endTime) - Date.parse(startTime)) * fraction + 12345,
    ).toISOString();
    return {
      id: "test-group-" + assetId + "-" + id,
      writtenAt,
      trader: { id: traderId, name: "PRIVATE_NAME" },
      source: { text: "PRIVATE_TEXT" },
      events: [
        {
          id: id + assetId * 100,
          type,
          direction: "long",
          assumed: false,
          retrospective: false,
          traderId,
          assetId,
          ...extra,
        },
      ],
      views: [],
    };
  }
  if (assetId === 2)
    return result([row(1, 700, 0.1)], { ...meta, hasMore: true, nextCursor: null });
  const rows = [
    row(1, 101, 0.16),
    row(2, 101, 0.24),
    row(3, 202, 0.36, "increase"),
    row(4, 303, 0.41),
    row(5, 404, 0.53, "open", { assumed: true }),
    row(6, 505, 0.82),
    row(7, 606, 0.91, "open", { retrospective: true }),
  ];
  if (q.has("cursor")) return result(rows.slice(0, 4), meta);
  return result(rows.slice(3), { ...meta, hasMore: true, nextCursor: "older" });
};
