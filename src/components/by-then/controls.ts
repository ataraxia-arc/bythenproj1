const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export function day(iso?: string) {
  return iso ? shortDate.format(new Date(iso)) : "…";
}
export function clock(iso?: string) {
  if (!iso) return "…";
  const ms = Date.parse(iso);
  return new Date(ms).toISOString().slice(11, ms % 1000 ? 23 : ms % 60000 ? 19 : 16);
}
export function stamp(iso?: string, year = false) {
  return iso ? day(iso) + (year ? " " + iso.slice(0, 4) : "") + ", " + clock(iso) : "…";
}
export function asInput(iso?: string) {
  return iso ? iso.replace(/Z$/, "").replace(/\.000$/, "") : "";
}
export function asIso(input: string) {
  return input && Number.isFinite(Date.parse(input + "Z"))
    ? new Date(input + "Z").toISOString()
    : "";
}
