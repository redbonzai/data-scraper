export const EXTRACTION_REPOSITORY = Symbol("EXTRACTION_REPOSITORY");
export const EXTRACTION_CLOCK = Symbol("EXTRACTION_CLOCK");
/** BullMQ queue with one job per site to read during a backfill (job id = read-<siteId>). */
export const EXTRACTION_BACKFILL_QUEUE = "extraction-backfill";
