/** Dates of job postings, always as calendar days ("2026-12-15") in the project's time zone. */

export interface FreshWindow {
  /** First fresh day. */
  from: string;
  /** Today. */
  to: string;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00:00(?:\.0+)?(?:Z|\+00:?00)?)?$/;

/** Calendar day of an instant in a time zone. */
export function dayIn(at: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/**
 * Posted day from a source's value, or null when it is not a full, real date. A date without a time (or exactly
 * midnight UTC, which is how sites serialise one) is taken as written; an instant is converted to the time zone.
 */
export function postedDay(raw: unknown, timeZone: string): string | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? safeDay(new Date(raw), timeZone) : null;
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  const d = DATE_ONLY.exec(value);
  if (d) {
    const day = `${d[1]}-${d[2]}-${d[3]}`;
    const parsed = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day) ? day : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return null;
  return safeDay(new Date(value.replace(" ", "T")), timeZone);
}

function safeDay(at: Date, timeZone: string): string | null {
  return Number.isNaN(at.getTime()) ? null : dayIn(at, timeZone);
}

/** The last `days` calendar days, today included: 7 days on the 15th is the 9th to the 15th. */
export function freshWindow(now: Date, timeZone: string, days: number): FreshWindow {
  const to = dayIn(now, timeZone);
  const first = new Date(`${to}T00:00:00Z`);
  first.setUTCDate(first.getUTCDate() - (days - 1));
  return { from: first.toISOString().slice(0, 10), to };
}

export type Freshness = "fresh" | "stale" | "undated";

/** A date in the future can't be a real posting date, so it counts as undated. */
export function freshnessOf(day: string | null, window: FreshWindow): Freshness {
  if (day === null || day > window.to) return "undated";
  return day < window.from ? "stale" : "fresh";
}
