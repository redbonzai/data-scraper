import { getDomain } from "tldts";

export type HiringContactStatus = "found" | "none";
/** Where the contact came from: the posting, the company's own site, an enrichment provider, or a shared inbox. */
export type HiringContactSource = "posting" | "site" | "enrichment" | "inbox";

export interface HiringContact {
  postingId: string;
  status: HiringContactStatus;
  source: HiringContactSource | null;
  name: string | null;
  title: string | null;
  email: string | null;
  emailStatus: string | null;
  phone: string | null;
  companyId: string | null;
  contactId: string | null;
  reason: string | null;
  credits: number;
  steps: string[];
  resolvedAt: Date;
}

const FREE_MAIL = new Set([
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "aol.com",
  "icloud.com",
  "live.com",
  "msn.com",
  "comcast.net",
  "att.net",
  "protonmail.com",
  "me.com",
]);

/** The company's domain: the posting's, or else its contact email's when that is a company address. */
export function companyDomainOf(companyDomain: string | null, contactEmail: string | null): string | null {
  if (companyDomain) return getDomain(companyDomain.toLowerCase()) ?? companyDomain.toLowerCase();
  const d = contactEmail?.split("@")[1]?.toLowerCase();
  if (!d || FREE_MAIL.has(d)) return null;
  return getDomain(d) ?? null;
}

/** A stored resolution is reused until it is older than the cache period; a suppressed one never is. */
export function needsResolving(
  existing: Pick<HiringContact, "resolvedAt"> | null,
  now: Date,
  cacheDays: number,
): boolean {
  return !existing || now.getTime() - existing.resolvedAt.getTime() > cacheDays * 86_400_000;
}
