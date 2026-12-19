import { parse } from "node-html-parser";
import { getDomain } from "tldts";
import { canonicalJobUrl, jobPostingFromPage, parseSitemap, type SitemapEntry } from "../domain/posting.js";
import { postedDay } from "../domain/posting-dates.js";
import {
  describeFailure,
  getOrThrow,
  isTransient,
  JobSourceError,
  type JobSourceAdapter,
  type JobSourceContext,
  type JobSourceItem,
  type PageFetcher,
} from "./job-source.port.js";

export interface JobPagesConfig {
  sitemaps: string[];
  list_pages: string[];
  url_contains: string;
}

const MAX_SITEMAPS = 40;
/** The site is struggling or refusing us: stop instead of trying every remaining page. */
const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * Careers sites and job boards whose job pages carry schema.org JobPosting data (Target, FedEx, DHL, UPS,
 * Trabajo.org). Finds job URLs in the sitemaps or list pages, opens only those that changed within the window, and
 * reads the structured data. Every request goes through the robots-aware fetcher.
 */
export class JobPagesAdapter implements JobSourceAdapter {
  readonly type = "job_pages" as const;

  constructor(
    private readonly cfg: JobPagesConfig,
    private readonly fetcher: PageFetcher,
  ) {}

  async *postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem> {
    let requests = 0;
    const entries = new Map<string, SitemapEntry>();
    const add = (e: SitemapEntry, from: string) => {
      const url = this.jobUrl(e.url, from);
      if (url && !entries.has(url)) entries.set(url, { url, lastmod: e.lastmod });
    };

    const sitemaps = [...this.cfg.sitemaps];
    for (let i = 0; i < sitemaps.length && i < MAX_SITEMAPS && requests < ctx.maxRequests; i++) {
      requests++;
      yield { kind: "request", metered: false };
      const at = sitemaps[i];
      const map = parseSitemap(await getOrThrow(this.fetcher, at));
      if (map.kind === "index") {
        for (const s of map.entries)
          if (sameSite(s.url, at) && !sitemaps.includes(s.url)) sitemaps.push(s.url);
      } else for (const e of map.entries) add(e, at);
    }
    for (const at of this.cfg.list_pages) {
      if (requests >= ctx.maxRequests) break;
      requests++;
      yield { kind: "request", metered: false };
      const html = await getOrThrow(this.fetcher, at);
      for (const a of parse(html).querySelectorAll("a[href]"))
        add({ url: a.getAttribute("href")!, lastmod: null }, at);
    }

    // A page last modified before the window can't have been posted inside it.
    let candidates = [...entries.values()].filter((e) => {
      const changed = postedDay(e.lastmod, ctx.timeZone);
      return changed === null || changed >= ctx.window.from;
    });
    // When job URLs carry the title, open only the ones that name a keyword.
    const words = ctx.keywords.map((k) => k.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    const named = candidates.filter((e) => words.some((w) => e.url.toLowerCase().includes(w)));
    if (candidates.some((e) => hasTitleInUrl(e.url))) candidates = named;
    candidates.sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""));

    let failures = 0;
    for (const [i, e] of candidates.entries()) {
      const version = e.lastmod ?? "";
      if (await ctx.isKnown(e.url, version)) {
        yield { kind: "unchanged" };
        continue;
      }
      if (requests >= ctx.maxRequests) {
        yield { kind: "more_left", remaining: candidates.length - i };
        return;
      }
      requests++;
      yield { kind: "request", metered: false };
      const r = await this.fetcher.get(e.url);
      if (r.kind === "ok") {
        failures = 0;
        const posting = jobPostingFromPage(r.body, e.url);
        yield posting
          ? { kind: "posting", url: e.url, version, posting }
          : {
              kind: "not_a_posting",
              url: e.url,
              version,
              reason: "not a job page (no job data, no call to apply)",
            };
      } else if (r.kind === "blocked_robots") {
        yield { kind: "blocked_robots", url: e.url };
      } else if (isTransient(r)) {
        const reason = describeFailure(r);
        if (r.kind === "http_error" && r.status === 429)
          throw new JobSourceError(`${e.url}: the site asked us to slow down (HTTP 429)`, true);
        if (++failures >= MAX_CONSECUTIVE_FAILURES)
          throw new JobSourceError(`Stopped after ${failures} failures in a row; the last: ${reason}`, true);
        yield { kind: "failed", url: e.url, reason };
      } else {
        yield { kind: "not_a_posting", url: e.url, version, reason: describeFailure(r) };
      }
    }
  }

  /** Absolute job URL on the same site, or null when the link is something else. */
  private jobUrl(raw: string, from: string): string | null {
    try {
      const url = new URL(raw, from).toString();
      if (!url.includes(this.cfg.url_contains) || !sameSite(url, from)) return null;
      return canonicalJobUrl(url);
    } catch {
      return null;
    }
  }
}

function sameSite(a: string, b: string): boolean {
  const d = getDomain(a);
  return d !== null && d === getDomain(b);
}

/** True for ".../warehouse-worker-joliet", false for ids such as ".../jobs/268212" or a hash. */
function hasTitleInUrl(url: string): boolean {
  return new URL(url).pathname
    .split("/")
    .some((s) => s.split("-").filter((w) => /^[a-z]{3,}$/i.test(w)).length >= 2);
}
