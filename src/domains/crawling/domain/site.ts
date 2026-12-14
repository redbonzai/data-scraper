import type { RobotsDecision } from "@core/fetch";
import type { PageType } from "./pages.js";

export type SiteStatus = "pending" | "crawling" | "done" | "blocked" | "error";

export interface Site {
  id: string;
  domain: string;
  status: SiteStatus;
  robotsDecision: RobotsDecision;
  crawlDelaySeconds: number | null;
  pagesFetched: number;
  lastCrawledAt: Date | null;
  blockedReason: string | null;
  lastError: string | null;
  companyId: string | null;
  /** Projects whose accepted hits point at this site. */
  projects: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PageRecord {
  id: string;
  siteId: string;
  url: string;
  pageType: PageType;
  httpStatus: number;
  contentHash: string;
  bytes: number;
  title: string | null;
  rendered: boolean;
  storageKey: string | null;
  fetchedAt: Date;
}

const DAY_MS = 86_400_000;

/** Whether a newly accepted hit should (re)crawl the site. */
export function shouldCrawl(
  site: Pick<Site, "status" | "lastCrawledAt">,
  now: Date,
  recrawlAfterDays: number,
): boolean {
  if (site.status === "pending" || site.status === "error") return true;
  if (site.status === "crawling") return false;
  return !site.lastCrawledAt || now.getTime() - site.lastCrawledAt.getTime() >= recrawlAfterDays * DAY_MS;
}

/** Content-addressed object key for raw HTML: identical pages are stored once. */
export const pageStorageKey = (contentHash: string) => `pages/${contentHash.slice(0, 2)}/${contentHash}.html`;
