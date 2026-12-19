import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { ProvidersConfigService } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { decidePolicy, type RegionSetting } from "@domains/compliance";
import { ProjectsService, type ProjectConfig } from "@domains/projects";
import { JobSourceRegistry } from "../adapters/job-source.registry.js";
import { JobSourceError, type JobSourceItem } from "../adapters/job-source.port.js";
import { DIRECTED_RUN_REPOSITORY, DISCOVERY_CLOCK, TARGET_SOURCE_REPOSITORY } from "../discovery.tokens.js";
import {
  canonicalJobUrl,
  excerptOf,
  genericContactOnly,
  matchesPlace,
  postingContact,
  scorePosting,
  shortHash,
  type PostingContact,
  type RawPosting,
} from "../domain/posting.js";
import { freshnessOf, freshWindow, postedDay, type FreshWindow } from "../domain/posting-dates.js";
import { ACTIVE_RUN_STATUSES } from "../domain/search-run.js";
import {
  keywordsFor,
  notRunnableReason,
  type DirectedRun,
  type TargetSource,
} from "../domain/target-source.js";
import { jobPostingFound } from "../events/discovery.events.js";
import { DirectedRunRepository } from "../repositories/directed-run.repository.js";
import { TargetSourceRepository } from "../repositories/target-source.repository.js";

type Verdict = "fresh" | "undated" | "stale" | "notRelevant";

interface RunRules {
  source: TargetSource;
  run: DirectedRun;
  keywords: string[];
  excludes: string[];
  regions: RegionSetting[];
  window: FreshWindow;
  timeZone: string;
  /** Changes when the filters change, so postings turned down earlier are looked at again. */
  filterHash: string;
}

/**
 * Executes a directed search in the worker. Every posting is saved as it is read: the URL check, the run counters
 * and the JobPostingFound event are one transaction. A restarted run skips what was already read, so it resumes.
 */
@Injectable()
export class DirectedRunExecutor {
  private readonly logger = new Logger(DirectedRunExecutor.name);

  constructor(
    @Inject(DIRECTED_RUN_REPOSITORY) private readonly runs: DirectedRunRepository,
    @Inject(TARGET_SOURCE_REPOSITORY) private readonly sources: TargetSourceRepository,
    private readonly registry: JobSourceRegistry,
    private readonly projects: ProjectsService,
    private readonly providers: ProvidersConfigService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    @Optional() @Inject(DISCOVERY_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(runId: string): Promise<void> {
    const run = await this.runs.findById(runId);
    if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) return;
    const fail = (error: string) => this.runs.finish(runId, "failed", this.now(), { error });
    const source = await this.sources.findById(run.sourceId);
    if (!source?.adapter) return fail("The source no longer exists or has no way to be read");
    // Checked again here: the terms or the source may have changed while the run was queued.
    const reason = notRunnableReason(source);
    if (reason) return fail(reason);
    if (
      process.env.NODE_ENV === "production" &&
      JobSourceRegistry.readsWebsite(source.adapter) &&
      this.providers.config.crawler.user_agent.includes(".invalid")
    )
      return fail(
        "Crawler identity not set: replace the URL in crawler.user_agent (config/providers.yaml) with your public bot page",
      );

    let config: ProjectConfig;
    let regions: RegionSetting[];
    try {
      config = await this.projects.getConfig(source.projectSlug);
      regions = (await this.projects.get(source.projectSlug)).regions;
    } catch {
      return fail(`Project ${source.projectSlug} is not loaded`);
    }
    const limit = await this.requestLimit(source);
    if (limit.max <= 0) return this.runs.finish(runId, "stopped_budget", this.now(), { error: limit.reason });

    await this.runs.markRunning(runId, this.now());
    const { timezone: timeZone, max_age_days: days } = config.directed_searches;
    const keywords = keywordsFor(source, config);
    const excludes = config.directed_searches.title_excludes;
    const rules: RunRules = {
      source,
      run,
      keywords,
      excludes,
      regions,
      window: freshWindow(this.now(), timeZone, days),
      timeZone,
      filterHash: shortHash([keywords, excludes, source.countries, source.locations, days]),
    };

    let note: string | null = null;
    let failures = 0;
    try {
      const items = this.registry.build(source, source.adapter).postings({
        keywords,
        window: rules.window,
        timeZone,
        maxRequests: limit.max,
        isKnown: async (url, version) =>
          (await this.runs.urlFingerprint(source.id, url)) === fingerprint(rules, version),
      });
      for await (const item of items) {
        if (item.kind === "more_left")
          note =
            item.remaining === null
              ? "Stopped at the request limit for one run; more results are left."
              : `Stopped at the request limit for one run; ${item.remaining} left for the next run.`;
        else if (item.kind === "failed") {
          failures++;
          this.logger.warn(`${source.name}: ${item.url}: ${item.reason}`);
        } else await this.save(item, rules);
      }
    } catch (err) {
      if (!(err instanceof JobSourceError)) throw err;
      return fail(err.message);
    }
    if (failures)
      note = [note, `${failures} page(s) could not be read and will be tried again.`]
        .filter(Boolean)
        .join(" ");
    await this.runs.finish(runId, "completed", this.now(), { note });
  }

  /** How many requests this run may make, from the per-run cap and (for Jooble) what is left of today's limit. */
  private async requestLimit(source: TargetSource): Promise<{ max: number; reason: string }> {
    if (source.adapter?.type !== "jooble")
      return { max: this.providers.config.discovery.max_pages_per_directed_run, reason: "" };
    const cfg = this.providers.config.job_feeds.jooble;
    const midnight = new Date(this.now());
    midnight.setUTCHours(0, 0, 0, 0);
    const left = cfg.max_requests_per_day - (await this.runs.apiRequestsSince(midnight));
    return {
      max: Math.min(cfg.max_requests_per_run, left),
      reason: `Jooble's daily limit of ${cfg.max_requests_per_day} requests is used up; it resets at midnight UTC`,
    };
  }

  private async save(
    item: Exclude<JobSourceItem, { kind: "more_left" | "failed" }>,
    rules: RunRules,
  ): Promise<void> {
    const runId = rules.run.id;
    const at = this.now();
    if (item.kind === "request")
      return this.runs.count(runId, item.metered ? { apiRequests: 1 } : { pagesFetched: 1 });
    if (item.kind === "unchanged") return this.runs.count(runId, { unchanged: 1 });
    if (item.kind === "blocked_robots") return this.runs.count(runId, { blockedRobots: 1 });
    const check = (outcome: string) => ({
      sourceId: rules.source.id,
      url: item.url,
      fingerprint: fingerprint(rules, item.version),
      outcome,
      at,
    });
    if (item.kind === "not_a_posting") return this.runs.saveUrlCheck(check(item.reason));

    const p = item.posting;
    const { verdict, score, postedOn } = judge(p, rules);
    await this.tx.run(async (tx) => {
      await this.runs.saveUrlCheck(check(verdict), tx);
      await this.runs.count(runId, { found: 1, [verdict]: 1 }, tx);
      if (verdict !== "fresh" && verdict !== "undated") return;
      const contact = allowedContact(p, rules);
      await this.outbox.record(
        tx,
        jobPostingFound(
          {
            projectSlug: rules.source.projectSlug,
            sourceId: rules.source.id,
            sourceName: rules.source.name,
            runId,
            adapter: rules.source.adapter!.type,
            externalId: p.externalId,
            url: p.url,
            canonicalUrl: canonicalJobUrl(p.url),
            title: p.title.slice(0, 300),
            // An employer's own name for itself can be an internal code ("DPDHL"), so the one an admin set wins.
            companyName:
              (rules.source.kind === "employer" ? rules.source.companyName : null) ?? p.companyName,
            // Only an employer source says whose domain it is; a job board lists many companies.
            companyDomain: rules.source.kind === "employer" ? rules.source.companyDomain : null,
            companyUrl: p.companyUrl ?? null,
            city: p.city,
            state: p.state,
            country: p.country,
            postedOn,
            sourceUpdatedOn: postedDay(p.updated, rules.timeZone),
            employmentType: p.employmentType,
            excerpt: excerptOf(p.text),
            contactName: contact?.name ?? null,
            contactEmail: contact?.email ?? null,
            contactPhone: contact?.phone ?? null,
            score,
          },
          at,
        ),
      );
    });
  }
}

const fingerprint = (r: RunRules, version: string) => `${r.filterHash}:${version}`;

/** Date first (cheapest and the strictest rule), then place, then relevance. */
function judge(p: RawPosting, r: RunRules): { verdict: Verdict; score: number; postedOn: string | null } {
  const day = postedDay(p.posted, r.timeZone);
  const freshness = freshnessOf(day, r.window);
  const { relevant, score } = scorePosting(p, r);
  const postedOn = freshness === "undated" ? null : day;
  if (freshness === "stale") return { verdict: "stale", score, postedOn };
  // An unstated country is accepted only where the source covers a single country.
  const inCountry = p.country ? r.source.countries.includes(p.country) : r.source.countries.length === 1;
  if (!inCountry || !matchesPlace(p, r.source.locations) || !relevant)
    return { verdict: "notRelevant", score, postedOn };
  return { verdict: freshness, score, postedOn };
}

/** The contact the posting publishes, reduced to what the region policy allows (Decision 0006). */
function allowedContact(p: RawPosting, r: RunRules): PostingContact | null {
  const contact = postingContact(p.text);
  if (!contact) return null;
  const policy = decidePolicy(
    {
      country: p.country ?? (r.source.countries.length === 1 ? r.source.countries[0] : null),
      domain: r.source.companyDomain,
      hasNanpPhone: contact.phone?.startsWith("+1") ?? false,
    },
    [r.regions],
  );
  return policy.personalData === "full" ? contact : genericContactOnly(contact);
}
