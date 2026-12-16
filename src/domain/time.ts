/** Canonical demo session. All Phase 0 instants sit on this UTC date. */
export const FIXTURE_DATE = "2026-01-15";

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isHm(value: string): boolean {
  return HM.test(value);
}

/** Build a UTC instant from an HH:MM clock time on a YYYY-MM-DD date. */
export function hmToIsoOn(date: string, hm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isHm(hm)) return null;
  return `${date}T${hm}:00.000Z`;
}

/** Build a UTC instant from an HH:MM clock time on the fixture date. */
export function hmToIso(hm: string): string | null {
  return hmToIsoOn(FIXTURE_DATE, hm);
}

export function isoToHm(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatHmUtc(hm: string): string {
  return `${hm} UTC`;
}

export function formatIsoUtc(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Unknown time";
  const stamp = new Date(ms).toISOString();
  const date = stamp.slice(0, 10);
  const clock = stamp.slice(11, ms % 1000 ? 23 : ms % 60000 ? 19 : 16);
  if (date === FIXTURE_DATE) return `${clock} UTC`;
  return `${date} ${clock} UTC`;
}

export function formatIsoFull(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Unknown time";
  const stamp = new Date(ms).toISOString();
  return `${stamp.slice(0, 10)} ${stamp.slice(11, ms % 1000 ? 23 : 19)} UTC`;
}

export function compareIso(a: string, b: string): number {
  return Date.parse(a) - Date.parse(b);
}

/** True when the instant falls on a UTC minute boundary. Sub-minute cutoffs must not be truncated. */
export function isExactUtcMinute(iso: string): boolean {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms % 60000 === 0;
}

export function utcDate(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}
