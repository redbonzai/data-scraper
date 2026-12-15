import { needsExtraction, type PageExtraction } from "./extraction.js";

/** What a backfill does with one site. */
export type BackfillAction = "crawl" | "read" | "up_to_date" | "in_progress" | "blocked";

export interface BackfillSite {
  status: "pending" | "crawling" | "done" | "blocked" | "error";
  pages: { id: string; contentHash: string; storageKey: string | null }[];
}

/**
 * - in progress (pending, crawling): left alone, the crawl is already on its way.
 * - blocked (robots.txt, unsafe address): never crawled, robots.txt is always honoured (Decision 0005).
 * - crawl: the last crawl failed, found no pages, or stored no HTML for some page (storage was off).
 * - read: every page's HTML is stored but some page has not been read by the current extractor.
 */
export function backfillAction(
  site: BackfillSite,
  extractions: Map<string, Pick<PageExtraction, "contentHash" | "extractorVersion" | "status">>,
  extractorVersion: string,
): BackfillAction {
  if (site.status === "pending" || site.status === "crawling") return "in_progress";
  if (site.status === "blocked") return "blocked";
  if (site.status === "error" || site.pages.length === 0 || site.pages.some((p) => !p.storageKey))
    return "crawl";
  return site.pages.some((p) =>
    needsExtraction(extractions.get(p.id) ?? null, p.contentHash, extractorVersion),
  )
    ? "read"
    : "up_to_date";
}

export interface BackfillPlan {
  sites: number;
  crawl: number;
  read: number;
  upToDate: number;
  inProgress: number;
  blocked: number;
  /** False when object storage is off: crawls would store no HTML, so nothing could be read afterwards. */
  storageEnabled: boolean;
}

export interface BackfillResult extends BackfillPlan {
  queuedCrawls: number;
  queuedReads: number;
}
