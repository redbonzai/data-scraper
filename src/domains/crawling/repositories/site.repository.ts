import type { Tx } from "@core/database";
import type { RobotsDecision } from "@core/fetch";
import type { PageType } from "../domain/pages.js";
import type { PageRecord, Site, SiteStatus } from "../domain/site.js";

export interface SiteFilter {
  q?: string;
  status?: SiteStatus;
  robotsDecision?: RobotsDecision;
  projectSlug?: string;
}

export interface NewPage {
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

export abstract class SiteRepository {
  /** Creates the site if new and records which hit pointed at it. */
  abstract upsertFromHit(
    input: { domain: string; projectSlug: string; hitId: string; url: string },
    tx?: Tx,
  ): Promise<Site>;
  abstract findById(id: string): Promise<Site | null>;
  abstract findByDomain(domain: string): Promise<Site | null>;
  /** Ids of the project's sites whose last crawl finished, oldest crawl first, at most `limit`. */
  abstract crawledIds(projectSlug: string, limit: number): Promise<string[]>;
  abstract list(filter: SiteFilter, skip: number, take: number): Promise<{ rows: Site[]; total: number }>;
  abstract listPages(
    siteId: string,
    skip: number,
    take: number,
  ): Promise<{ rows: PageRecord[]; total: number }>;
  abstract findPage(id: string): Promise<PageRecord | null>;
  /** Every page of a site, oldest first (a site has at most crawler.max_pages_per_site pages). */
  abstract allPages(siteId: string): Promise<PageRecord[]>;
  abstract linkCompany(siteId: string, companyId: string, tx?: Tx): Promise<void>;
  abstract listIdsToResume(): Promise<string[]>;
  abstract markCrawling(id: string): Promise<void>;
  abstract setRobots(id: string, decision: RobotsDecision, crawlDelaySeconds: number | null): Promise<void>;
  abstract markBlocked(id: string, reason: string, at: Date, tx?: Tx): Promise<void>;
  abstract markError(id: string, error: string, at: Date): Promise<void>;
  abstract markDone(id: string, at: Date, note: string | null, tx?: Tx): Promise<number>;
  abstract savePage(siteId: string, page: NewPage, tx: Tx): Promise<PageRecord>;
}
