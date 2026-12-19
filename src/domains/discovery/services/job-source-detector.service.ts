import { Injectable } from "@nestjs/common";
import { parse } from "node-html-parser";
import { getDomain } from "tldts";
import { PoliteFetchService } from "@core/fetch";
import type { JobAdapterConfig } from "@domains/projects";
import { describeFailure, JobSourceError } from "../adapters/job-source.port.js";
import { detectJobBoard } from "../domain/job-boards.js";
import { parseSitemap } from "../domain/posting.js";

/** Most sitemap files read while looking for job URLs. */
const MAX_SITEMAP_LOOKUPS = 6;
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

/**
 * Works out how to read the jobs of any site (Decisions 0014, 0018): its board's published listing API when one is
 * linked, Jibe, a job sitemap, or job links on the page itself. Every request goes through the robots-aware
 * fetcher. Used by directed searches (target-source checks) and by company jobs (boards a careers link points at).
 */
@Injectable()
export class JobSourceDetector {
  constructor(private readonly fetcher: PoliteFetchService) {}

  /** What the URL alone says: Jooble, or a board with a published feed. Fetches nothing. */
  fromUrl(url: string): JobAdapterConfig | null {
    if (getDomain(url) === "jooble.org") return { type: "jooble", company_names: [] };
    return detectJobBoard(url)?.feed ?? null;
  }

  /**
   * Reads the page and finds how its jobs can be read, or null when it has neither a feed nor job pages with
   * structured data. Throws a JobSourceError when the page can't be read (robots.txt, not found, unreachable).
   */
  async detect(url: string): Promise<JobAdapterConfig | null> {
    const page = await this.fetcher.get(url);
    if (page.kind !== "ok") throw new JobSourceError(`The page could not be read: ${describeFailure(page)}`);
    const root = parse(page.body, { blockTextElements: { script: false, style: false } });
    const refs = [
      ...root.querySelectorAll("a[href]").map((a) => a.getAttribute("href")!),
      ...root.querySelectorAll("iframe[src], script[src]").map((e) => e.getAttribute("src")!),
    ];
    for (const ref of refs) {
      let abs: string;
      try {
        abs = new URL(ref, page.finalUrl).toString();
      } catch {
        continue;
      }
      const feed = detectJobBoard(abs)?.feed;
      if (feed) return feed;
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
    const links = refs.map((r) => {
      try {
        return new URL(r, page.finalUrl).toString();
      } catch {
        return r;
      }
    });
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
