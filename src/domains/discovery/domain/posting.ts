import { parse } from "node-html-parser";
import { findPhoneNumbersInText } from "libphonenumber-js";
import { createHash } from "node:crypto";
import { contains, normalizeText } from "./triage.js";

/** One opening as a source describes it, before any filtering. */
export interface RawPosting {
  externalId: string;
  url: string;
  title: string;
  companyName: string | null;
  city: string | null;
  state: string | null;
  /** ISO 3166 alpha-2, or null when the source doesn't say. */
  country: string | null;
  /** The source's own posted date, unparsed; null when it has none. */
  posted: string | number | null;
  /** "Last updated", for sources that give only that. Never treated as the posted date. */
  updated: string | null;
  employmentType: string | null;
  /** Plain text of the description (or the snippet a feed gives). */
  text: string;
  /** The employer's own website when the source says (schema.org hiringOrganization sameAs/url). */
  companyUrl?: string | null;
}

export interface PostingContact {
  name: string | null;
  email: string | null;
  phone: string | null;
}

export const EXCERPT_LENGTH = 300;

export function htmlToText(html: string): string {
  // Many feeds escape their HTML once more ("&lt;p&gt;"), so decode until there are no escaped tags left.
  let source = html;
  for (let i = 0; i < 2 && /&lt;\/?[a-z]/i.test(source); i++)
    source = source
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  const spaced = source.replace(/<(br|\/p|\/li|\/div|\/h\d|\/tr)\b[^>]*>/gi, " $&");
  return parse(spaced).text.replace(/\s+/g, " ").trim();
}

export function excerptOf(text: string): string | null {
  if (!text) return null;
  if (text.length <= EXCERPT_LENGTH) return text;
  const cut = text.slice(0, EXCERPT_LENGTH);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), EXCERPT_LENGTH - 40)).trimEnd()}…`;
}

/** Same page under different tracking links is one URL. */
export function canonicalJobUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  for (const key of [...u.searchParams.keys()])
    if (/^(utm_|gclid|fbclid|msclkid|src$|source$|ref$)/i.test(key)) u.searchParams.delete(key);
  u.searchParams.sort();
  u.hostname = u.hostname.toLowerCase();
  return u.toString().replace(/\?$/, "").replace(/\/$/, "");
}

// ── countries and places ────────────────────────────────────────────────────

const COUNTRY_CODES: ReadonlyMap<string, string> = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const out = new Map<string, string>();
  for (let a = 65; a <= 90; a++)
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      // Skips withdrawn codes that share a name with a current one (DD and DE are both "Germany").
      if (new Intl.Locale(`und-${code}`).region !== code) continue;
      const name = names.of(code);
      if (name && name !== code && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), code);
    }
  for (const alias of ["usa", "u.s.", "u.s.a.", "united states of america", "united states"])
    out.set(alias, "US");
  out.set("united kingdom", "GB");
  out.set("uk", "GB");
  return out;
})();

/** "US", "usa", "United States of America" → "US"; null when unrecognised. */
export function countryCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase() === "UK" ? "GB" : v.toUpperCase();
  return COUNTRY_CODES.get(v.toLowerCase()) ?? null;
}

const US_STATES: Readonly<Record<string, string>> = Object.fromEntries(
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming"
    .split("|")
    .map((s) => [s.slice(0, 2), s.slice(3)]),
);
const STATE_CODES = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));

/** "Texas" and "TX" → "TX"; anything that is not a US state is returned as written. */
export function stateCode(raw: string | null): string | null {
  if (!raw?.trim()) return null;
  const v = raw.trim();
  if (US_STATES[v.toUpperCase()]) return v.toUpperCase();
  return STATE_CODES.get(v.toLowerCase()) ?? v;
}

/** "Houston, TX" / "Houston, Texas, United States" → its parts. A lone "United States" is only a country. */
export function parsePlace(raw: string | null): Pick<RawPosting, "city" | "state" | "country"> {
  const parts = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const last = parts.at(-1);
  if (!last) return { city: null, state: null, country: null };
  const isState = (s: string) => {
    const code = stateCode(s);
    return code !== null && US_STATES[code] !== undefined;
  };
  // "CA" and "DE" are states here, not Canada and Germany: a lone two-letter ending is read as a US state first.
  if (isState(last))
    return { city: parts.length > 1 ? parts[0] : null, state: stateCode(last), country: "US" };
  const country = countryCode(last);
  if (!country) return { city: parts[0], state: parts.length > 1 ? last : null, country: null };
  const rest = parts.slice(0, -1);
  const region = rest.length > 1 || (rest.length === 1 && isState(rest[0])) ? rest.at(-1)! : null;
  const city = rest.length > 1 || !region ? (rest[0] ?? null) : null;
  return { city, state: country === "US" ? stateCode(region) : region, country };
}

export function matchesPlace(p: Pick<RawPosting, "city" | "state">, locations: readonly string[]): boolean {
  if (locations.length === 0) return true;
  const city = p.city?.toLowerCase() ?? null;
  const state = stateCode(p.state)?.toLowerCase() ?? null;
  return locations.some((l) => {
    const wanted = parsePlace(l);
    if (wanted.city && wanted.state)
      return wanted.city.toLowerCase() === city && wanted.state.toLowerCase() === state;
    return l.trim().toLowerCase() === city || stateCode(l)?.toLowerCase() === state;
  });
}

// ── relevance ───────────────────────────────────────────────────────────────

export interface TitleRules {
  keywords: readonly string[];
  excludes: readonly string[];
}

const TITLE_MATCH = 0.7;
const PER_TEXT_KEYWORD = 0.1;

/**
 * The title decides whether a posting is relevant; the description only raises the score (0.1 for each different
 * keyword it names, up to 1.0) so that the most typical jobs sort first.
 */
export function scorePosting(
  p: Pick<RawPosting, "title" | "text">,
  rules: TitleRules,
): { relevant: boolean; score: number } {
  const title = normalizeText(p.title);
  if (!rules.keywords.some((k) => contains(title, k)) || rules.excludes.some((k) => contains(title, k)))
    return { relevant: false, score: 0 };
  const body = normalizeText(p.text);
  const named = rules.keywords.filter((k) => contains(body, k)).length;
  return {
    relevant: true,
    score: Math.round(Math.min(1, TITLE_MATCH + PER_TEXT_KEYWORD * named) * 100) / 100,
  };
}

// ── companies ───────────────────────────────────────────────────────────────

export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.,'’]/g, "")
    .replace(/[^a-z0-9&]+/g, " ")
    .replace(/\b(inc|incorporated|llc|ltd|corp|co|lp)\s*$/g, "")
    .trim();
}

// ── contacts ────────────────────────────────────────────────────────────────

const EMAIL = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9][a-z0-9.-]{0,200}\.[a-z]{2,24}/gi;
/** Inboxes that are not for hiring: disability accommodation, equal-opportunity, privacy, automated senders. */
const NOT_HIRING =
  /(accommodat|accessib|disab|\bada\b|^ada|eeo|privacy|legal|compliance|no-?reply|donotreply|fraud|security|webmaster|support)/i;
const NOT_HIRING_CONTEXT = /(accommodat|disabilit|accessib|scam|fraud|privacy)/i;
/** Personal webmail is never used for outreach (Phase 5 compliance rules). */
const WEBMAIL = new Set(
  "gmail.com googlemail.com yahoo.com ymail.com hotmail.com outlook.com live.com msn.com aol.com icloud.com me.com proton.me protonmail.com gmx.com mail.com comcast.net att.net verizon.net sbcglobal.net".split(
    " ",
  ),
);
const GENERIC_INBOX =
  /^(hr|jobs?|careers?|recruit(ing|ment|er|ers)?|talent|hiring|employment|staffing|info|contact|office|people|apply|resumes?|humanresources|human\.resources)([._-]?[a-z0-9]*)?$/i;
const NAMED =
  /(?:[Cc]ontact|[Rr]each out to|[Aa]ttention|[Aa]ttn|[Ss]end (?:your )?resume to|[Rr]ecruiter(?: is)?|[Hh]iring [Mm]anager(?: is)?)\s*:?\s+([A-Z][a-z]+(?:\s[A-Z]\.)?\s[A-Z][a-z]+(?:-[A-Z][a-z]+)?)(?![a-z])/;

/** The hiring contact a posting publishes, if any. Accommodation, privacy and webmail addresses never count. */
export function postingContact(text: string): PostingContact | null {
  const around = (at: number, len: number) => text.slice(Math.max(0, at - 160), at + len + 60);
  let email: string | null = null;
  for (const m of text.matchAll(EMAIL)) {
    const value = m[0].toLowerCase().replace(/\.$/, "");
    const [local, host] = value.split("@") as [string, string];
    if (WEBMAIL.has(host) || NOT_HIRING.test(local) || NOT_HIRING_CONTEXT.test(around(m.index, value.length)))
      continue;
    email = value;
    break;
  }
  let phone: string | null = null;
  for (const m of findPhoneNumbersInText(text, "US")) {
    if (NOT_HIRING_CONTEXT.test(around(m.startsAt, m.endsAt - m.startsAt))) continue;
    if (!m.number.isValid()) continue;
    phone = m.number.number;
    break;
  }
  if (!email && !phone) return null;
  return { name: NAMED.exec(text)?.[1] ?? null, email, phone };
}

/** What may be kept of a contact where only generic inboxes are allowed (Decision 0006). */
export function genericContactOnly(c: PostingContact): PostingContact | null {
  const local = c.email?.split("@")[0] ?? "";
  return GENERIC_INBOX.test(local) ? { name: null, email: c.email, phone: null } : null;
}

// ── schema.org JobPosting ───────────────────────────────────────────────────

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;
const first = (v: unknown): unknown => (Array.isArray(v) ? (v as unknown[])[0] : v);

function* nodes(v: unknown): Generator<Json> {
  if (Array.isArray(v)) for (const x of v as unknown[]) yield* nodes(x);
  else if (isObject(v)) {
    yield v;
    if ("@graph" in v) yield* nodes(v["@graph"]);
  }
}

/** The JobPosting a page describes in JSON-LD, or null when it has none. */
export function jobPostingFromHtml(html: string, pageUrl: string): RawPosting | null {
  return jobPostingsFromHtml(html, pageUrl, 1)[0] ?? null;
}

/** Every JobPosting a page describes in JSON-LD (a careers page can list several), up to `max`. */
export function jobPostingsFromHtml(html: string, pageUrl: string, max = 200): RawPosting[] {
  const out: RawPosting[] = [];
  for (const script of parse(html, { blockTextElements: { script: true, style: false } }).querySelectorAll(
    'script[type="application/ld+json"]',
  )) {
    let data: unknown;
    try {
      data = JSON.parse(script.rawText);
    } catch {
      continue;
    }
    for (const n of nodes(data)) {
      const types = Array.isArray(n["@type"]) ? (n["@type"] as unknown[]) : [n["@type"]];
      const title = text(n.title);
      if (!types.includes("JobPosting") || !title) continue;
      const place = first(n.jobLocation);
      const address = isObject(place) ? place.address : undefined;
      const a = isObject(address) ? address : {};
      const rawCountry = isObject(a.addressCountry) ? a.addressCountry.name : a.addressCountry;
      const country = countryCode(rawCountry);
      const parsed = typeof address === "string" ? parsePlace(address) : null;
      const org = n.hiringOrganization;
      const id = n.identifier;
      const region = text(a.addressRegion);
      const own = text(n.url);
      const url = own && /^https?:\/\//i.test(own) ? own : pageUrl;
      out.push({
        externalId: text(isObject(id) ? id.value : id) ?? canonicalJobUrl(url),
        url,
        title: htmlToText(title),
        companyName: text(isObject(org) ? org.name : org),
        city: text(a.addressLocality) ?? parsed?.city ?? null,
        state: (country === "US" || country === null ? stateCode(region) : region) ?? parsed?.state ?? null,
        country: country ?? parsed?.country ?? null,
        posted: text(n.datePosted),
        updated: null,
        employmentType: text(first(n.employmentType)),
        text: htmlToText(text(n.description) ?? ""),
        companyUrl: isObject(org) ? (websiteOf(org.sameAs) ?? websiteOf(org.url)) : null,
      });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** The first http(s) URL in a schema.org value (a string or a list of them). */
function websiteOf(v: unknown): string | null {
  for (const x of Array.isArray(v) ? (v as unknown[]) : [v]) {
    const t = text(x);
    if (t && /^https?:\/\//i.test(t)) return t;
  }
  return null;
}

const GENERIC_TITLE =
  /^(apply( now)?|view job|job details?|learn more|details|careers?|jobs?|search jobs|home|welcome)$/i;
const APPLY = /\b(apply( now| for this (job|position))?|submit (your )?application)\b/i;

/**
 * One job from a job page: its JSON-LD JobPosting when it has one; otherwise, when the page reads like a single
 * job (a heading and a call to apply), a posting from the page itself (title, text, no posted date). Pages that
 * list or describe something else give null. Relevance is decided later by the title rules, as for any posting.
 */
export function jobPostingFromPage(html: string, pageUrl: string): RawPosting | null {
  const structured = jobPostingFromHtml(html, pageUrl);
  if (structured) return structured;
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
  const body = root.querySelector("body") ?? root;
  const visible = htmlToText(body.toString());
  if (!APPLY.test(visible)) return null;
  const clean = (t: string | null | undefined) => t?.replace(/\s+/g, " ").trim() ?? "";
  const pageTitle = clean(root.querySelector("title")?.text).split(/\s+[|–—]\s+|\s+-\s+/)[0];
  const title = [
    clean(root.querySelector("h1")?.text),
    clean(root.querySelector('meta[property="og:title"]')?.getAttribute("content")),
    pageTitle,
  ].find((t) => t.length >= 3 && t.length <= 150 && !GENERIC_TITLE.test(t));
  if (!title) return null;
  return {
    externalId: canonicalJobUrl(pageUrl),
    url: pageUrl,
    title: htmlToText(title),
    companyName: null,
    city: null,
    state: null,
    country: null,
    posted: null,
    updated: null,
    employmentType: null,
    text: visible.slice(0, 20_000),
    companyUrl: null,
  };
}

export interface SitemapEntry {
  url: string;
  lastmod: string | null;
}

/** Reads a sitemap or sitemap index. Regex-based: files reach several MB and the format is flat. */
export function parseSitemap(xml: string): { kind: "index" | "urls"; entries: SitemapEntry[] } {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : "urls";
  const entries: SitemapEntry[] = [];
  for (const block of xml.split(/<(?:url|sitemap)>/i).slice(1)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(block)?.[1]?.replace(/&amp;/g, "&");
    if (loc) entries.push({ url: loc, lastmod: /<lastmod>\s*([^<\s]+)/i.exec(block)?.[1] ?? null });
  }
  return { kind, entries };
}

/** Short stable hash, used to notice that a source's filters changed. */
export const shortHash = (v: unknown): string =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 12);
