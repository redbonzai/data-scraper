import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ProvidersConfigService } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { ProjectsService } from "@domains/projects";
import {
  SearchProviderError,
  type SearchProvider,
  type SearchRequest,
  type SearchResponse,
} from "../adapters/search-provider.port.js";
import { SearchProviderRegistry } from "../adapters/search-provider.registry.js";
import {
  DISCOVERY_CLOCK,
  DISCOVERY_SLEEP,
  SEARCH_PROFILE_REPOSITORY,
  SEARCH_RUN_REPOSITORY,
} from "../discovery.tokens.js";
import { countryOf, triageRules } from "../domain/rules.js";
import { estimateCredits } from "../domain/search-profile.js";
import { ACTIVE_RUN_STATUSES, monthStart } from "../domain/search-run.js";
import { triageHit } from "../domain/triage.js";
import { jobListingFound, searchHitAccepted } from "../events/discovery.events.js";
import { SearchProfileRepository } from "../repositories/search-profile.repository.js";
import { SearchRunRepository, type NewHit } from "../repositories/search-run.repository.js";

type CallOutcome =
  | { kind: "ok"; provider: string; response: SearchResponse; costUsd: number }
  | { kind: "budget"; providers: string[] }
  | { kind: "failed"; provider: string | null; error: string };

/** Consecutive failed searches after which a run gives up (the providers are likely down or misconfigured). */
export const MAX_CONSECUTIVE_FAILURES = 3;
const RETRY_DELAY_MS = 2000;
const DAY_MS = 86_400_000;

/**
 * Executes a search run in the worker. Works through the run's pending (query × location) executions, so a
 * restarted worker resumes where it stopped. Each completed call is saved atomically with its hits and the
 * SearchHitAccepted events (outbox). Stops at the monthly provider budget.
 */
@Injectable()
export class SearchRunExecutor {
  private readonly logger = new Logger(SearchRunExecutor.name);
  private readonly nextCallAt = new Map<string, number>();

  constructor(
    @Inject(SEARCH_RUN_REPOSITORY) private readonly runs: SearchRunRepository,
    @Inject(SEARCH_PROFILE_REPOSITORY) private readonly profiles: SearchProfileRepository,
    private readonly registry: SearchProviderRegistry,
    private readonly projects: ProjectsService,
    private readonly providers: ProvidersConfigService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    @Optional() @Inject(DISCOVERY_CLOCK) private readonly now: () => Date = () => new Date(),
    @Optional()
    @Inject(DISCOVERY_SLEEP)
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async execute(runId: string): Promise<void> {
    const run = await this.runs.findById(runId);
    if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) return;
    const profile = await this.profiles.findById(run.profileId);
    if (!profile) return this.runs.finish(runId, "failed", this.now(), "The search profile no longer exists");
    let project;
    try {
      project = await this.projects.getConfig(profile.projectSlug);
    } catch {
      return this.runs.finish(runId, "failed", this.now(), `Project ${profile.projectSlug} is not loaded`);
    }
    await this.runs.markRunning(runId, this.now());

    const chain = this.registry.chain(profile.provider);
    if (chain.length === 0)
      return this.runs.finish(
        runId,
        "failed",
        this.now(),
        "No search provider is usable: set SERPER_API_KEY in the environment (or enable a fallback provider with its key)",
      );

    const rules = triageRules(profile, project, this.providers.config.discovery.listing_domains);
    const accepted = new Set(await this.runs.acceptedDomains(runId));
    let consecutiveFailures = 0;
    let failed = 0;

    for (const ex of await this.runs.pendingExecutions(runId)) {
      if (profile.freshnessDays > 0) {
        const last = await this.runs.lastExecutedAt(ex.query, ex.location);
        if (last && this.now().getTime() - last.getTime() < profile.freshnessDays * DAY_MS) {
          await this.runs.skipExecution(ex.id, runId);
          continue;
        }
      }
      const req: SearchRequest = {
        query: ex.query,
        location: ex.location,
        num: profile.maxResultsPerQuery,
        country: countryOf(ex.location),
      };
      const outcome = await this.call(chain, req);
      if (outcome.kind === "budget") {
        return this.runs.finish(
          runId,
          "stopped_budget",
          this.now(),
          `Monthly budget reached for ${outcome.providers.join(", ")} (providers.yaml monthly_budget_usd)`,
        );
      }
      if (outcome.kind === "failed") {
        failed++;
        consecutiveFailures++;
        await this.runs.failExecution(ex.id, outcome.provider, outcome.error, this.now());
        this.logger.warn(`Search failed (${ex.query} / ${ex.location ?? "-"}): ${outcome.error}`);
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES)
          return this.runs.finish(
            runId,
            "failed",
            this.now(),
            `Stopped after repeated search failures: ${outcome.error}`,
          );
        continue;
      }
      consecutiveFailures = 0;
      const at = this.now();
      const hits: NewHit[] = outcome.response.results.map((r) => {
        const t = triageHit(r, rules, accepted);
        return {
          id: randomUUID(),
          query: ex.query,
          location: ex.location,
          rank: r.rank,
          url: r.url,
          title: r.title,
          snippet: r.snippet,
          domain: t.domain,
          score: t.score,
          decision: t.decision,
          reasons: t.reasons,
        };
      });
      await this.tx.run(async (tx) => {
        await this.runs.recordExecution(
          {
            executionId: ex.id,
            runId,
            provider: outcome.provider,
            results: outcome.response.results.length,
            credits: outcome.response.credits,
            costUsd: outcome.costUsd,
            hits,
            at,
          },
          tx,
        );
        await this.outbox.record(
          tx,
          ...hits
            .filter((h) => h.decision === "accepted")
            .map((h) =>
              searchHitAccepted(
                {
                  hitId: h.id,
                  runId,
                  profileId: profile.id,
                  projectSlug: profile.projectSlug,
                  url: h.url,
                  domain: h.domain,
                  score: h.score,
                },
                at,
              ),
            ),
          // Job boards and directories aren't companies, but their jobs lead to companies (Decision 0018).
          ...hits
            .filter((h) => h.decision === "listing")
            .map((h) =>
              jobListingFound(
                { hitId: h.id, runId, projectSlug: profile.projectSlug, url: h.url, domain: h.domain },
                at,
              ),
            ),
        );
      });
    }
    await this.runs.finish(runId, "completed", this.now(), failed ? `${failed} search(es) failed` : null);
  }

  /** Tries each provider in order (one retry on a transient error), skipping any over its monthly budget. */
  private async call(chain: SearchProvider[], req: SearchRequest): Promise<CallOutcome> {
    const overBudget: string[] = [];
    let lastError: { provider: string; error: string } | null = null;
    const since = monthStart(this.now());
    for (const provider of chain) {
      const s = this.registry.settings(provider.name);
      const estimate = estimateCredits(req.num) * s.costPerCreditUsd;
      if ((await this.runs.spentSince(provider.name, since)) + estimate > s.monthlyBudgetUsd) {
        overBudget.push(provider.name);
        continue;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        await this.throttle(provider.name, s.minIntervalMs);
        try {
          const response = await provider.search(req);
          return {
            kind: "ok",
            provider: provider.name,
            response,
            costUsd: response.credits * s.costPerCreditUsd,
          };
        } catch (err) {
          if (!(err instanceof SearchProviderError)) throw err;
          lastError = { provider: provider.name, error: err.message };
          if (!err.retryable) break;
          if (attempt === 0) await this.sleep(RETRY_DELAY_MS);
        }
      }
    }
    if (!lastError && overBudget.length) return { kind: "budget", providers: overBudget };
    return {
      kind: "failed",
      provider: lastError?.provider ?? null,
      error: lastError?.error ?? "no provider",
    };
  }

  private async throttle(provider: string, minIntervalMs: number): Promise<void> {
    const t = this.now().getTime();
    const next = this.nextCallAt.get(provider) ?? 0;
    if (next > t) await this.sleep(next - t);
    this.nextCallAt.set(provider, Math.max(t, next) + minIntervalMs);
  }
}
