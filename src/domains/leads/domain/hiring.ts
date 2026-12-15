import type { Provenance } from "./company-draft.js";

/** What Lead Engine already knows about reaching a company's hiring side (from its own site). */
export interface HiringOptions {
  companyId: string;
  companyName: string;
  /** Named people with a usable email, best title first. */
  people: { contactId: string; name: string; title: string | null; email: string; phone: string | null }[];
  /** Recruiting or HR inboxes (hr@, jobs@, careers@…). */
  hiringInboxes: string[];
  /** General inboxes (info@, contact@…), the last resort. */
  generalInboxes: string[];
  /** The company's main (non-fax) phone, for the call list. */
  phone: string | null;
}

/** A hiring contact found on a posting or through an enrichment provider, to keep as a Lead Engine contact. */
export interface HiringContactInput {
  domain: string;
  companyName: string;
  projectSlug: string;
  source: "posting" | "enrichment";
  name: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  country: string | null;
  provenance: Provenance;
}

/** Ranks named people by the wanted titles (earliest match first); people with no matching title come last. */
export function rankByTitle<T extends { title: string | null; name: string }>(
  people: T[],
  titles: string[],
): T[] {
  const wanted = titles.map((t) => t.toLowerCase());
  const rank = (p: T) => {
    const i = wanted.findIndex((w) => (p.title ?? "").toLowerCase().includes(w));
    return i === -1 ? wanted.length : i;
  };
  return [...people].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** A named person counts as a hiring contact only when their title matches one of the wanted titles. */
export function isHiringTitle(title: string | null, titles: string[]): boolean {
  const t = (title ?? "").toLowerCase();
  return t !== "" && titles.some((w) => t.includes(w.toLowerCase()));
}
