import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { PoliteFetchService, type RobotsDecision } from "@core/fetch";
import { ProjectsService, type JobAdapterConfig } from "@domains/projects";
import { JobSourceRegistry } from "../adapters/job-source.registry.js";
import { JobSourceError } from "../adapters/job-source.port.js";
import { DISCOVERY_CLOCK } from "../discovery.tokens.js";
import { JobSourceDetector } from "./job-source-detector.service.js";
import { freshWindow, postedDay } from "../domain/posting-dates.js";
import { keywordsFor, TERMS_REASON, type SurveyResult, type TargetSource } from "../domain/target-source.js";

/** Most requests one check makes to read one sample job. */
const MAX_SAMPLE_REQUESTS = 45;
const MAX_SAMPLE_PAGES_WITHOUT_JOB = 3;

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
    private readonly detector: JobSourceDetector,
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
      let adapter = pinned ?? this.detector.fromUrl(source.url);
      if (!adapter || JobSourceRegistry.readsWebsite(adapter)) {
        const status = await this.fetcher.robotsStatus(source.url);
        robots = status.decision;
        if (robots === "disallowed") return no("robots.txt does not allow reading this site", robots);
        if (robots === "unknown")
          return no(`The site could not be reached (${status.failure ?? "unknown"})`, robots);
        adapter ??= await this.detector.detect(source.url);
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
}
