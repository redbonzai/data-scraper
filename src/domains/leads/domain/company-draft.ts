import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { PolicyDecision, SuppressionMatcher } from "@domains/compliance";
import type { AddressValue, PersonValue, SiteFinding } from "@domains/extraction";

export type ContactPointType =
  "email" | "phone" | "linkedin" | "facebook" | "instagram" | "x" | "youtube" | "tiktok" | "website";
export type Segment = "smb_employer" | "staffing_agency" | "enterprise" | "unknown";

export interface Provenance {
  pageId: string | null;
  url: string | null;
  source: "scrape" | "posting" | "enrichment";
  confidence: number;
  evidence: string | null;
  observedAt: string;
}

export interface DraftContactPoint {
  type: ContactPointType;
  value: string;
  role: string | null;
  confidence: number;
  suppressed: boolean;
  /** Name of the person this point belongs to (must match a draft contact). */
  contactName: string | null;
  provenance: Provenance[];
}

export interface DraftContact {
  name: string;
  title: string | null;
  linkedinUrl: string | null;
  suppressed: boolean;
  provenance: Provenance[];
}

export type DraftLocation = AddressValue & {
  key: string;
  country: string;
  isHq: boolean;
  provenance: Provenance[];
};

export interface CompanyDraft {
  domain: string;
  name: string;
  description: string | null;
  segment: Segment;
  country: string | null;
  city: string | null;
  region: string | null;
  personalData: PolicyDecision["personalData"];
  contactPoints: DraftContactPoint[];
  locations: DraftLocation[];
  hiringSignals: { roleTitle: string; pageId: string | null; url: string | null }[];
  contacts: DraftContact[];
}

const MIN_CONFIDENCE = 0.5;
const CC_TLDS: Record<string, string> = {
  uk: "GB",
  ca: "CA",
  mx: "MX",
  de: "DE",
  fr: "FR",
  es: "ES",
  it: "IT",
  nl: "NL",
  ie: "IE",
  br: "BR",
  ar: "AR",
  cl: "CL",
  pe: "PE",
  gt: "GT",
  cr: "CR",
  pa: "PA",
  au: "AU",
  in: "IN",
};

const tally = (m: Map<string, number>, k: string | null | undefined, w: number) =>
  k && m.set(k, (m.get(k) ?? 0) + w);
const top = (m: Map<string, number>) =>
  [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

/** Country from the site's addresses, then its phone numbers, then a country-code domain. */
export function inferCountry(findings: SiteFinding[], domain: string): string | null {
  const byAddress = new Map<string, number>();
  for (const f of findings)
    if (f.kind === "address") tally(byAddress, (f.data as AddressValue | undefined)?.country, f.confidence);
  const fromAddress = top(byAddress);
  if (fromAddress) return fromAddress;
  const byPhone = new Map<string, number>();
  for (const f of findings)
    if (f.kind === "phone" && !(f.data as { fax?: boolean } | undefined)?.fax)
      tally(byPhone, parsePhoneNumberFromString(f.value)?.country, f.confidence);
  return top(byPhone) ?? CC_TLDS[domain.split(".").pop() ?? ""] ?? null;
}

export const hasNanpPhone = (findings: SiteFinding[]) =>
  findings.some((f) => f.kind === "phone" && f.value.startsWith("+1"));

const provenance = (f: SiteFinding, at: string): Provenance[] =>
  f.sources.map((s) => ({
    pageId: s.pageId,
    url: s.url,
    source: "scrape",
    confidence: f.confidence,
    evidence: f.evidence,
    observedAt: at,
  }));

/** "John Keystone, CEO" / "Maria Gonzalez - Branch Manager" → name and title. */
export function splitNameTitle(raw: string): { name: string; title: string | null } {
  const [name, ...rest] = raw.split(/\s*(?:,|\s[-–—|]\s)\s*/);
  return { name: (name ?? raw).trim(), title: rest.join(", ").trim() || null };
}

const looksLikeName = (s: string) => /^[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+){1,3}$/.test(s);

export interface DraftInput {
  domain: string;
  findings: SiteFinding[];
  policy: PolicyDecision;
  country: string | null;
  suppressions: SuppressionMatcher;
  enterprise: boolean;
  now: Date;
}

/**
 * Builds the company a site describes. Region policy decides what is kept about people: under
 * generic_inboxes_only, personal emails, named contacts and personal LinkedIn profiles are dropped entirely.
 */
export function buildCompanyDraft(input: DraftInput): CompanyDraft {
  const { findings, policy, suppressions } = input;
  const at = input.now.toISOString();
  const full = policy.personalData === "full";
  const ok = (f: SiteFinding) => f.confidence >= MIN_CONFIDENCE;
  const domainSuppressed = suppressions.domainSuppressed(input.domain);

  const contacts = new Map<string, DraftContact>();
  const addContact = (name: string, title: string | null, linkedinUrl: string | null, f: SiteFinding) => {
    const prev = contacts.get(name);
    contacts.set(name, {
      name,
      title: prev?.title ?? title,
      linkedinUrl: prev?.linkedinUrl ?? linkedinUrl,
      suppressed: domainSuppressed,
      provenance: [...(prev?.provenance ?? []), ...provenance(f, at)],
    });
  };

  const points: DraftContactPoint[] = [];
  const point = (
    type: ContactPointType,
    value: string,
    role: string | null,
    f: SiteFinding | null,
    contactName: string | null = null,
  ) =>
    points.push({
      type,
      value,
      role,
      confidence: f?.confidence ?? 1,
      suppressed: domainSuppressed || suppressions.matches(type, value),
      contactName,
      provenance: f ? provenance(f, at) : [],
    });

  point("website", `https://${input.domain}`, null, null);
  for (const f of findings.filter(ok)) {
    const data = f.data ?? {};
    if (f.kind === "email") {
      const generic = data.generic === true;
      const personName = typeof data.personName === "string" ? data.personName : null;
      if (!generic && !full) continue;
      if (personName && full) addContact(personName, null, null, f);
      point("email", f.value, (data.role as string | null) ?? null, f, full ? personName : null);
    } else if (f.kind === "phone") {
      point("phone", f.value, data.fax ? "fax" : ((data.role as string | null) ?? null), f);
    } else if (f.kind === "social") {
      point(data.network as ContactPointType, f.value, null, f);
    } else if (f.kind === "person" && full) {
      const p = data as Partial<PersonValue>;
      const { name, title } = splitNameTitle(p.name ?? f.value);
      const linkedin = f.value.includes("linkedin.com/in/") ? f.value : null;
      if (!looksLikeName(name)) continue;
      addContact(name, p.title ?? title, linkedin, f);
      if (p.email) point("email", p.email, null, f, name);
      if (p.phone) point("phone", p.phone, null, f, name);
    }
  }

  const locations: DraftLocation[] = findings
    .filter((f) => f.kind === "address" && ok(f))
    .map((f) => {
      const a = f.data as AddressValue;
      return {
        ...a,
        key: f.value,
        country: a.country ?? input.country ?? "US",
        isHq: false,
        provenance: provenance(f, at),
      };
    });
  const hq = [...locations].sort(
    (a, b) => (b.provenance[0]?.confidence ?? 0) - (a.provenance[0]?.confidence ?? 0),
  )[0];
  if (hq) hq.isHq = true;

  const best = (kind: SiteFinding["kind"]) => findings.find((f) => f.kind === kind && ok(f)) ?? null;
  const staffing = findings.some((f) => f.kind === "segment_hint" && f.value === "staffing_agency");
  const name = best("company_name")?.value ?? input.domain;

  return {
    domain: input.domain,
    name: name.slice(0, 200),
    description: best("description")?.value ?? null,
    segment: input.enterprise ? "enterprise" : staffing ? "staffing_agency" : "unknown",
    country: input.country,
    city: hq?.city ?? null,
    region: policy.region,
    personalData: policy.personalData,
    contactPoints: dedupePoints(points),
    locations,
    hiringSignals: findings
      .filter((f) => f.kind === "job_title" && ok(f))
      .map((f) => ({
        roleTitle: f.value.slice(0, 200),
        pageId: f.sources[0]?.pageId ?? null,
        url: f.sources[0]?.url ?? null,
      })),
    contacts: [...contacts.values()],
  };
}

function dedupePoints(points: DraftContactPoint[]): DraftContactPoint[] {
  const byKey = new Map<string, DraftContactPoint>();
  for (const p of points) {
    const key = `${p.type}\u0000${p.value}`;
    const prev = byKey.get(key);
    byKey.set(
      key,
      prev
        ? {
            ...prev,
            confidence: Math.max(prev.confidence, p.confidence),
            role: prev.role ?? p.role,
            contactName: prev.contactName ?? p.contactName,
            provenance: [...prev.provenance, ...p.provenance],
          }
        : p,
    );
  }
  return [...byKey.values()];
}
