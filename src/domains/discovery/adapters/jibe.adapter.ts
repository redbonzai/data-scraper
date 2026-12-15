import { htmlToText, countryCode, stateCode } from "../domain/posting.js";
import { freshnessOf, postedDay } from "../domain/posting-dates.js";
import {
  getOrThrow,
  JobSourceError,
  type JobSourceAdapter,
  type JobSourceContext,
  type JobSourceItem,
  type PageFetcher,
} from "./job-source.port.js";

interface JibeJob {
  slug?: string;
  req_id?: string;
  title?: string;
  description?: string;
  hiring_organization?: string;
  city?: string;
  state?: string;
  country_code?: string;
  country?: string;
  posted_date?: string;
  employment_type?: string;
}

/**
 * Careers sites built on iCIMS Jibe (H-E-B). Reads the JSON list the careers page itself loads, newest first, and
 * stops at the first posting older than the window: one pass, instead of a search per keyword or a visit per job.
 */
export class JibeAdapter implements JobSourceAdapter {
  readonly type = "jibe" as const;

  constructor(
    private readonly cfg: { base_url: string },
    private readonly fetcher: PageFetcher,
  ) {}

  async *postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem> {
    const seen = new Set<string>();
    for (let page = 1; ; page++) {
      if (page > ctx.maxRequests) {
        yield { kind: "more_left", remaining: null };
        return;
      }
      const url = new URL("/api/jobs", this.cfg.base_url);
      url.search = new URLSearchParams({
        page: String(page),
        sortBy: "posted_date",
        descending: "true",
      }).toString();
      yield { kind: "request", metered: false };
      const jobs = parseJobs(await getOrThrow(this.fetcher, url.toString()), url.toString());
      let reachedOlder = false;
      for (const j of jobs) {
        const id = j.slug ?? j.req_id;
        if (!id || !j.title) continue;
        if (freshnessOf(postedDay(j.posted_date, ctx.timeZone), ctx.window) === "stale") {
          reachedOlder = true;
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        const jobUrl = new URL(`/jobs/${encodeURIComponent(id)}`, this.cfg.base_url).toString();
        const version = j.posted_date ?? "";
        if (await ctx.isKnown(jobUrl, version)) {
          yield { kind: "unchanged" };
          continue;
        }
        const country = countryCode(j.country_code) ?? countryCode(j.country);
        yield {
          kind: "posting",
          url: jobUrl,
          version,
          posting: {
            externalId: id,
            url: jobUrl,
            title: htmlToText(j.title),
            companyName: j.hiring_organization ?? null,
            city: j.city ?? null,
            state: country === "US" ? stateCode(j.state ?? null) : (j.state ?? null),
            country,
            posted: j.posted_date ?? null,
            updated: null,
            employmentType: j.employment_type ?? null,
            text: htmlToText(j.description ?? ""),
          },
        };
      }
      if (reachedOlder || jobs.length === 0) return;
    }
  }
}

function parseJobs(body: string, url: string): JibeJob[] {
  try {
    const data = JSON.parse(body) as { jobs?: { data?: JibeJob }[] };
    if (Array.isArray(data.jobs)) return data.jobs.map((j) => j.data ?? {});
  } catch {
    /* reported below */
  }
  throw new JobSourceError(`${url}: the job list was not in the expected format`);
}
