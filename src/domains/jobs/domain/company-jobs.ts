import { parse } from "node-html-parser";
import { getDomain } from "tldts";
import {
  canonicalJobUrl,
  excerptOf,
  genericContactOnly,
  postedDay,
  postingContact,
  scorePosting,
  type RawPosting,
  type TitleRules,
} from "@domains/discovery";
import type { JobOrigin } from "./job-posting.js";

export interface PageLink {
  url: string;
  text: string;
}

/** One place a company's jobs were read from, and what it gave, in words for the admin. */
export interface JobSourceLine {
  name: string;
  kind: Exclude<JobOrigin, "directed">;
  status: "read" | "partial" | "failed" | "unsupported" | "nothing";
  found: number;
  kept: number;
  note: string | null;
}

export type CompanyJobReadStatus = "done" | "no_jobs" | "failed";

export interface CompanyJobRead {
  projectSlug: string;
  domain: string;
  siteId: string | null;
  status: CompanyJobReadStatus;
  sources: JobSourceLine[];
  found: number;
  kept: number;
  closed: number;
  note: string | null;
  readAt: Date;
}

const SKIP_EXTENSIONS = /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|docx?|xlsx?|css|js|xml|json|txt|mp4)$/i;
/** A path segment naming a job list, followed by something that names one job. */
const JOB_PATH =
  /\/(jobs?|careers?|positions?|openings?|vacanc(y|ies)|requisitions?|opportunit(y|ies)|job-details?)\/[^/?#]+/i;
const JOB_QUERY = /[?&](gh_jid|jobid|job_id|jid|reqid|requisitionid|postingid|posting_id)=/i;
const NOT_A_JOB =
  /\/(search|category|categories|departments?|locations?|teams?|benefits|culture|faqs?|login|sign-?in|talent-?community|saved-?jobs|job-?alerts?|students?|internships?-?program|life-at|our-?people|events?)(\/|$)/i;

/** Every link on a page, made absolute. */
export function linksIn(html: string, baseUrl: string): PageLink[] {
  const out: PageLink[] = [];
  for (const a of parse(html, { blockTextElements: { script: false, style: false } }).querySelectorAll(
    "a[href]",
  )) {
    const href = a.getAttribute("href");
    if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    try {
      out.push({
        url: new URL(href, baseUrl).toString(),
        text: a.text.trim().replace(/\s+/g, " ").slice(0, 120),
      });
    } catch {
      continue;
    }
  }
  return out;
}

/**
 * Links that look like one job each on the company's own site (same registrable domain, careers subdomains
 * included), best first, up to `max`. Pages that list or filter jobs are left out.
 */
export function jobPageLinks(
  links: PageLink[],
  siteDomain: string,
  exclude: string[],
  max: number,
): string[] {
  const skip = new Set(exclude.map(canonicalJobUrl));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of links) {
    let u: URL;
    try {
      u = new URL(l.url);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    if (getDomain(u.hostname) !== siteDomain) continue;
    if (SKIP_EXTENSIONS.test(u.pathname) || NOT_A_JOB.test(u.pathname)) continue;
    const target = `${u.pathname}${u.search}`;
    if (!JOB_PATH.test(target) && !JOB_QUERY.test(target)) continue;
    const key = canonicalJobUrl(u.toString());
    if (skip.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(u.toString());
    if (out.length >= max) break;
  }
  return out;
}

export interface CompanyPostingContext {
  projectSlug: string;
  companyDomain: string;
  companyName: string | null;
  origin: Exclude<JobOrigin, "directed">;
  adapter: string;
  sourceName: string;
  timeZone: string;
  /** Today in the project's time zone (YYYY-MM-DD); a posted date after it is not a real one. */
  today: string;
  rules: TitleRules;
  /** Region policy for the posting's country (Decision 0006). */
  personalData(country: string | null, hasNanpPhone: boolean): "full" | "generic_inboxes_only";
}

export interface CompanyPostingDraft {
  projectSlug: string;
  sourceId: null;
  sourceName: string;
  origin: Exclude<JobOrigin, "directed">;
  externalId: string;
  url: string;
  canonicalUrl: string;
  title: string;
  companyName: string | null;
  companyDomain: string;
  city: string | null;
  state: string | null;
  country: string | null;
  postedOn: string | null;
  sourceUpdatedOn: string | null;
  employmentType: string | null;
  excerpt: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  score: number;
  adapter: string;
  runId: null;
}

/**
 * A job read from a company's own site, a job board or Apollo, as a posting of that company — or null when its
 * title isn't relevant to the project. Every open job is kept, fresh or not; freshness is worked out on read.
 */
export function companyPosting(raw: RawPosting, ctx: CompanyPostingContext): CompanyPostingDraft | null {
  const { relevant, score } = scorePosting(raw, ctx.rules);
  if (!relevant) return null;
  const day = postedDay(raw.posted, ctx.timeZone);
  const found = postingContact(raw.text);
  const contact =
    found && ctx.personalData(raw.country, found.phone?.startsWith("+1") ?? false) !== "full"
      ? genericContactOnly(found)
      : found;
  return {
    projectSlug: ctx.projectSlug,
    sourceId: null,
    sourceName: ctx.sourceName,
    origin: ctx.origin,
    externalId: raw.externalId.slice(0, 300),
    url: raw.url,
    canonicalUrl: canonicalJobUrl(raw.url),
    title: raw.title.slice(0, 300),
    companyName: ctx.companyName ?? raw.companyName,
    companyDomain: ctx.companyDomain,
    city: raw.city,
    state: raw.state,
    country: raw.country,
    postedOn: day !== null && day <= ctx.today ? day : null,
    sourceUpdatedOn: postedDay(raw.updated, ctx.timeZone),
    employmentType: raw.employmentType,
    excerpt: excerptOf(raw.text),
    contactName: contact?.name ?? null,
    contactEmail: contact?.email ?? null,
    contactPhone: contact?.phone ?? null,
    score,
    adapter: ctx.adapter,
    runId: null,
  };
}

/** The overall status of a read from its source lines. */
export function readStatus(sources: JobSourceLine[], kept: number): CompanyJobReadStatus {
  if (kept > 0) return "done";
  return sources.length > 0 && sources.every((s) => s.status === "failed") ? "failed" : "no_jobs";
}
