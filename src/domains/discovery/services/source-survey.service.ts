import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { parse } from "node-html-parser";
import { getDomain } from "tldts";
import { PoliteFetchService, type RobotsDecision } from "@core/fetch";
import { ProjectsService, type JobAdapterConfig } from "@domains/projects";
import { JobSourceRegistry } from "../adapters/job-source.registry.js";
import { describeFailure, JobSourceError } from "../adapters/job-source.port.js";
import { DISCOVERY_CLOCK } from "../discovery.tokens.js";
import { parseSitemap } from "../domain/posting.js";
import { freshWindow, postedDay } from "../domain/posting-dates.js";
import { keywordsFor, TERMS_REASON, type SurveyResult, type TargetSource } from "../domain/target-source.js";

/** Most requests one check makes to look for sitemaps, and to read one sample job. */
const MAX_SITEMAP_LOOKUPS = 6;
const MAX_SAMPLE_REQUESTS = 45;
const MAX_SAMPLE_PAGES_WITHOUT_JOB = 3;
const JOB_PATHS = [
  "/job/",
  "/jobs/",
  "/job-",
  "/careers/",
  "/openings/",
  "/vacancy/",
  "/vacancies/",
  "/positions/",
];

const ATS_LINKS: { type: "greenhouse" | "lever" | "smartrecruiters"; pattern: RegExp }[] = [
  {
    type: "greenhouse",
    pattern: /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([A-Za-z0-9_-]+)/,
  },
  { type: "lever", pattern: /jobs\.lever\.co\/([A-Za-z0-9_-]+)/ },
  { type: "smartrecruiters", pattern: /(?:careers|jobs)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/ },
];

/**
 * Checks whether a target source can be read: its recorded terms, robots.txt, which adapter fits (an official feed
 * first, structured job pages second) and whether its postings carry a date. Reads at most one sample job.
 */
@Injectable()
export class SourceSurveyService {
  private readonly logger = new Logger(SourceSurveyService.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly fetcher: PoliteFetchService,
    private readonly projects: ProjectsService,
    @Optional() @Inject(DISCOVERY_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async survey(source: TargetSource): Promise<SurveyResult> {
    const pinned = source.adapterPinned ? source.adapter : null;
    const no = (supportReason: string, robots: RobotsDecision = "unknown"): SurveyResult => ({
      support: "unsupported",
      supportReason,
      robots,
      hasPostedDate: null,
      adapter: pinned,
    });
    // Nothing is fetched from a site whose terms prohibit it.
    if (source.termsStatus === "restricted") return no(TERMS_REASON);
    if (this.registry.usingFake)
      return {
        support: "supported",
        supportReason: null,
        robots: "allowed",
        hasPostedDate: true,
        adapter: pinned ?? { type: "job_pages", sitemaps: [], list_pages: [], url_contains: "/jobs/" },
      };

    let robots: RobotsDecision = "unknown";
    try {
      let adapter = pinned ?? adapterFromUrl(source.url);
      if (!adapter || JobSourceRegistry.readsWebsite(adapter)) {
        const status = await this.fetcher.robotsStatus(source.url);
        robots = status.decision;
        if (robots === "disallowed") return no("robots.txt does not allow reading this site", robots);
        if (robots === "unknown")
          return no(`The site could not be reached (${status.failure ?? "unknown"})`, robots);
        adapter ??= await this.detect(source.url);
        if (!adapter)
          return no("No job feed and no job pages with structured data were found on this site", robots);
      }
      const sample = await this.sample(source, adapter);
      if (sample.failure) return no(sample.failure, robots);
      return {
        support: "supported",
        supportReason: sample.dated
          ? null
          : "Its postings have no posted date, so they are listed as undated and never used for outreach",
        robots,
        hasPostedDate: sample.dated,
        adapter,
      };
    } catch (err) {
      if (!(err instanceof JobSourceError)) throw err;
      this.logger.log(`Source check for ${source.name}: ${err.message}`);
      return no(err.message, robots);
    }
  }

  /** Reads one posting the way a run would. */
  private async sample(
    source: TargetSource,
    adapter: JobAdapterConfig,
  ): Promise<{ failure: string; dated: null } | { failure: null; dated: boolean }> {
    const config = await this.projects.getConfig(source.projectSlug);
    const timeZone = config.directed_searches.timezone;
    const items = this.registry.build(source, adapter).postings({
      keywords: keywordsFor(source, config),
      window: freshWindow(this.now(), timeZone, config.directed_searches.max_age_days),
      timeZone,
      maxRequests: adapter.type === "jooble" ? 1 : MAX_SAMPLE_REQUESTS,
      isKnown: () => Promise.resolve(false),
    });
    let misses = 0;
    let lastMiss = "";
    for await (const item of items) {
      if (item.kind === "posting")
        return { failure: null, dated: postedDay(item.posting.posted, timeZone) !== null };
      if (item.kind === "blocked_robots")
        return { failure: "robots.txt does not allow reading its job pages", dated: null };
      if (item.kind === "not_a_posting" || item.kind === "failed") {
        lastMiss = item.reason;
        if (++misses >= MAX_SAMPLE_PAGES_WITHOUT_JOB) break;
      }
    }
    if (misses) return { failure: `Its job pages could not be read: ${lastMiss}`, dated: null };
    // The source answered properly and simply has nothing matching right now.
    return { failure: null, dated: adapter.type !== "jooble" };
  }

  private async detect(url: string): Promise<JobAdapterConfig | null> {
    const page = await this.fetcher.get(url);
    if (page.kind !== "ok") throw new JobSourceError(`The page could not be read: ${describeFailure(page)}`);
    for (const { type, pattern } of ATS_LINKS) {
      const board = pattern.exec(page.body)?.[1];
      if (board && board !== "embed") return { type, board };
    }
    const origin = new URL(page.finalUrl).origin;
    if (/jibecdn\.com/i.test(page.body)) return { type: "jibe", base_url: origin };

    const sitemaps = await this.fetcher.sitemaps(page.finalUrl);
    const found = await this.jobSitemap(
      sitemaps.length ? sitemaps : [`${origin}/sitemap.xml`],
      page.finalUrl,
    );
    if (found)
      return { type: "job_pages", sitemaps: [found.sitemap], list_pages: [], url_contains: found.path };
    const links = parse(page.body)
      .querySelectorAll("a[href]")
      .map((a) => a.getAttribute("href")!);
    const path = jobPath(links);
    return path ? { type: "job_pages", sitemaps: [], list_pages: [page.finalUrl], url_contains: path } : null;
  }

  /**
   * The first sitemap (or index) that leads to job URLs. Ones under the same path as the page come first (a site may
   * have one per country: /us/en/, /dach/de/), then ones named after jobs.
   */
  private async jobSitemap(
    urls: string[],
    pageUrl: string,
  ): Promise<{ sitemap: string; path: string } | null> {
    const domain = getDomain(pageUrl);
    const usable = (u: string) => !/\.gz$/i.test(u) && getDomain(u) === domain;
    const rank = (u: string) => sharedPath(u, pageUrl) * 2 + Number(/job|career/i.test(new URL(u).pathname));
    const byJob = (a: string, b: string) => rank(b) - rank(a);
    const queue = urls
      .filter(usable)
      .sort(byJob)
      .map((u) => ({ read: u, use: u }));
    for (let i = 0; i < queue.length && i < MAX_SITEMAP_LOOKUPS; i++) {
      const { read, use } = queue[i];
      const r = await this.fetcher.get(read);
      if (r.kind !== "ok") continue;
      const map = parseSitemap(r.body);
      const locs = map.entries.map((e) => e.url);
      if (map.kind === "index") {
        // Keep the index, so new sitemap files it adds later are followed too.
        queue.splice(
          i + 1,
          0,
          ...locs
            .filter(usable)
            .sort(byJob)
            .map((u) => ({ read: u, use })),
        );
        continue;
      }
      const path = jobPath(locs.filter(usable));
      if (path) return { sitemap: use, path };
    }
    return null;
  }
}

/** How many leading path segments two URLs have in common. */
function sharedPath(a: string, b: string): number {
  const [x, y] = [a, b].map((u) => new URL(u).pathname.split("/").filter(Boolean)) as [string[], string[]];
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}

/** The path part that job URLs share, when at least three different URLs carry it. */
function jobPath(urls: string[]): string | null {
  for (const p of JOB_PATHS) {
    const n = new Set(urls.filter((u) => new RegExp(`${p}[^/?#]+`).test(u))).size;
    if (n >= 3) return p;
  }
  return null;
}

function adapterFromUrl(url: string): JobAdapterConfig | null {
  if (getDomain(url) === "jooble.org") return { type: "jooble", company_names: [] };
  for (const { type, pattern } of ATS_LINKS) {
    const board = pattern.exec(url)?.[1];
    if (board) return { type, board };
  }
  return null;
}
