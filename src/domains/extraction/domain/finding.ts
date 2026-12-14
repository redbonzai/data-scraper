/** One value found on a page, with where it came from and how sure we are (Decision: evidence for every value). */
export type FindingKind =
  | "company_name"
  | "description"
  | "email"
  | "phone"
  | "address"
  | "social"
  | "job_title"
  | "person"
  | "segment_hint";

/** How the value was found: structured data is most reliable, free text least. */
export type FindingMethod =
  "jsonld" | "microdata" | "mailto" | "tel" | "anchor" | "meta" | "title" | "text" | "domain";

export type AddressValue = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
};

export type PersonValue = {
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
};

export interface Finding {
  kind: FindingKind;
  /** Normalized value: lowercase email, E.164 phone, canonical social URL, plain text otherwise. */
  value: string;
  /** Extra structure for addresses, people, emails (role/generic) and phones (role). */
  data?: Record<string, unknown>;
  confidence: number;
  /** Text around the value on the page (≤ 200 chars), shown to admins as proof. */
  evidence: string;
  method: FindingMethod;
}

export interface PageContext {
  url: string;
  pageType: "home" | "contact" | "about" | "careers" | "team" | "locations" | "other";
  /** Registrable domain of the site, e.g. acme.com. */
  siteDomain: string;
  /** ISO country used to read local phone numbers (from the TLD; US by default). */
  defaultCountry: string;
}

export const RULES_EXTRACTOR_VERSION = "rules-1";

export const clamp01 = (n: number) => Math.max(0, Math.min(1, Math.round(n * 100) / 100));

/** Keeps the best finding per (kind, value): highest confidence wins, ties keep the first seen. */
export function dedupeFindings(findings: Finding[]): Finding[] {
  const best = new Map<string, Finding>();
  for (const f of findings) {
    const key = `${f.kind}\u0000${f.value}`;
    const prev = best.get(key);
    if (!prev || f.confidence > prev.confidence)
      best.set(key, prev ? { ...f, data: { ...prev.data, ...f.data } } : f);
  }
  return [...best.values()];
}
