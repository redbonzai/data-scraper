export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function formatUsd(n: number): string {
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function formatBytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(startIso: string | null, endIso: string | null): string {
  if (!startIso) return "—";
  const ms = (endIso ? new Date(endIso).getTime() : Date.now()) - new Date(startIso).getTime();
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** "metro_list:us_top_100" → "us_top_100 list"; "explicit" → "custom". */
export function describeLocations(source: string, count: number): string {
  if (count === 0) return "No location";
  const list = source.startsWith("metro_list:") ? source.slice("metro_list:".length) : null;
  return list ? `${count} (${list})` : `${count} (custom)`;
}

export function formatPercent(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/** "+17135550142" → "+1 713 555 0142"; other countries keep E.164 with a space after the country code. */
export function formatPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export function formatAddress(a: { line1: string | null; line2?: string | null; city: string | null; region: string | null; postalCode: string | null; country: string | null }): string {
  const cityLine = [a.city, [a.region, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.line1, a.line2, cityLine, a.country].filter(Boolean).join(", ");
}

export const SEGMENT_LABELS: Record<string, string> = {
  smb_employer: "SMB employer",
  staffing_agency: "Staffing agency",
  enterprise: "Enterprise",
  unknown: "Unknown",
};

/** A calendar day ("2026-12-15") as written, without shifting it into the viewer's time zone. */
export function formatDay(day: string | null): string {
  return day ? new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }) : "—";
}
