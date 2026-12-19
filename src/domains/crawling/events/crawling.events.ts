import { createDomainEvent, type DomainEvent } from "@core/database";
import type { PageType } from "../domain/pages.js";

export const PAGE_FETCHED = "PageFetched";
export type PageFetchedPayload = {
  pageId: string;
  siteId: string;
  domain: string;
  url: string;
  pageType: PageType;
  contentHash: string;
  storageKey: string | null;
  rendered: boolean;
};

export function pageFetched(p: PageFetchedPayload, at: Date): DomainEvent<PageFetchedPayload> {
  return createDomainEvent(PAGE_FETCHED, "Site", p.siteId, p, at);
}

export const SITE_CRAWLED = "SiteCrawled";
/** A crawl finished with at least the home page stored. Its pages are already recorded (PageFetched each). */
export type SiteCrawledPayload = { siteId: string; domain: string; pagesFetched: number };

export function siteCrawled(p: SiteCrawledPayload, at: Date): DomainEvent<SiteCrawledPayload> {
  return createDomainEvent(SITE_CRAWLED, "Site", p.siteId, p, at);
}

export const SITE_BLOCKED = "SiteBlocked";
export type SiteBlockedPayload = { siteId: string; domain: string; reason: string };

export function siteBlocked(p: SiteBlockedPayload, at: Date): DomainEvent<SiteBlockedPayload> {
  return createDomainEvent(SITE_BLOCKED, "Site", p.siteId, p, at);
}
