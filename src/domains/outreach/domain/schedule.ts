/** Send windows and daily caps in the project's time zone. Pure; `now` is always passed in. */

export interface LocalTime {
  /** 0 (Sun) to 6 (Sat). */
  weekday: number;
  hour: number;
  minute: number;
  /** YYYY-MM-DD in the time zone. */
  day: string;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localTime(now: Date, timeZone: string): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    weekday: WEEKDAYS[parts.weekday ?? ""] ?? 0,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    day: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** True when `now` falls on a send day, at or after the start hour and before the end hour (local). */
export function windowOpen(
  now: Date,
  timeZone: string,
  w: { sendDays: number[]; sendStartHour: number; sendEndHour: number },
): boolean {
  const t = localTime(now, timeZone);
  return w.sendDays.includes(t.weekday) && t.hour >= w.sendStartHour && t.hour < w.sendEndHour;
}

/** The instant the local calendar day containing `now` began. Found by search, so DST changes need no special case. */
export function startOfLocalDay(now: Date, timeZone: string): Date {
  const day = localTime(now, timeZone).day;
  // Local midnight lies between 14 h before and 12 h after UTC midnight of the same date; `now` is after it.
  let lo = Date.parse(`${day}T00:00:00Z`) - 15 * 3_600_000; // local day before `day`
  let hi = now.getTime(); // local day is `day`
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (localTime(new Date(mid), timeZone).day < day) lo = mid;
    else hi = mid;
  }
  // Offsets are whole minutes, so midnight is on a minute boundary within the last second before `hi`.
  return new Date(Math.floor(hi / 60_000) * 60_000);
}
