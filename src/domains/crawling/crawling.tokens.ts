export const SITE_REPOSITORY = Symbol("SITE_REPOSITORY");
export const PAGE_RENDERER = Symbol("PAGE_RENDERER");
/** BullMQ queue with one job per site crawl (job id = crawl-<siteId>, so a site is never crawled twice at once). */
export const SITE_CRAWLS_QUEUE = "site-crawls";
export const CRAWLING_CLOCK = Symbol("CRAWLING_CLOCK");
