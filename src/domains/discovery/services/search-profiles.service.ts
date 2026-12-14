import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap } from "@nestjs/common";
import cronParser from "cron-parser";
import { AuditService } from "@core/audit";
import { LocationListsService, ProvidersConfigService } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { ConfigError, ConflictError, NotFoundError } from "@core/error";
import { ProjectsService, type ProjectConfig } from "@domains/projects";
import { SearchProviderRegistry } from "../adapters/search-provider.registry.js";
import { DISCOVERY_CLOCK, SEARCH_PROFILE_REPOSITORY } from "../discovery.tokens.js";
import {
  normalizeProfileInput,
  type SearchProfile,
  type SearchProfileInput,
} from "../domain/search-profile.js";
import { searchProfileChanged } from "../events/discovery.events.js";
import { SearchProfileRepository } from "../repositories/search-profile.repository.js";

export interface SearchProfileView extends SearchProfile {
  /** True when the cron schedule actually fires (profile active and schedules enabled in providers.yaml). */
  scheduleActive: boolean;
  nextRunAt: Date | null;
}

/** Fields accepted from the app. `locationList` expands a named list from config/locations. */
export type ProfileWrite = Partial<Omit<SearchProfileInput, "locationSource">> & {
  locationList?: string | null;
};

type ConfigProfile = ProjectConfig["search_profiles"][number];

@Injectable()
export class SearchProfilesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SearchProfilesService.name);

  constructor(
    @Inject(SEARCH_PROFILE_REPOSITORY) private readonly profiles: SearchProfileRepository,
    private readonly projects: ProjectsService,
    private readonly registry: SearchProviderRegistry,
    private readonly locations: LocationListsService,
    private readonly providers: ProvidersConfigService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    @Optional() @Inject(DISCOVERY_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** API start: mirror every project's YAML profiles (the worker follows ProjectConfigChanged events). */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.PROCESS_ROLE === "worker") return;
    for (const p of await this.projects.list()) await this.syncProject(p.slug);
  }

  async list(projectSlug: string): Promise<SearchProfileView[]> {
    await this.projects.get(projectSlug);
    return (await this.profiles.listByProject(projectSlug)).map((p) => this.view(p));
  }

  async get(id: string): Promise<SearchProfileView> {
    return this.view(await this.require(id));
  }

  async require(id: string): Promise<SearchProfile> {
    const p = await this.profiles.findById(id);
    if (!p) throw new NotFoundError("SearchProfile", id);
    return p;
  }

  async create(projectSlug: string, write: ProfileWrite, actor: string): Promise<SearchProfileView> {
    const config = await this.projects.getConfig(projectSlug);
    const input = this.normalize(
      {
        name: write.name ?? "",
        queries: write.queries ?? [],
        locations: [],
        locationSource: "explicit",
        segments: write.segments ?? [],
        excludeDomains: write.excludeDomains ?? [],
        provider: write.provider ?? null,
        schedule: write.schedule ?? null,
        maxResultsPerQuery: write.maxResultsPerQuery ?? 10,
        freshnessDays: write.freshnessDays ?? 7,
        active: write.active ?? true,
      },
      write,
      config,
    );
    if (await this.profiles.findByName(projectSlug, input.name))
      throw new ConflictError(`A search profile named "${input.name}" already exists in ${projectSlug}`);
    const created = await this.tx.run(async (tx) => {
      const p = await this.profiles.create({ ...input, projectSlug, source: "ui" }, tx);
      await this.audit.record(
        { actor, action: "search_profile.created", entityType: "SearchProfile", entityId: p.id, after: p },
        tx,
      );
      await this.outbox.record(tx, searchProfileChanged(p.id, projectSlug, actor));
      return p;
    });
    return this.view(created);
  }

  /** App edits. Profiles from YAML only allow toggling `active`; everything else is edited in the file. */
  async update(id: string, write: ProfileWrite, actor: string): Promise<SearchProfileView> {
    const current = await this.require(id);
    if (current.source === "config") {
      const extra = Object.keys(write).filter(
        (k) => k !== "active" && write[k as keyof ProfileWrite] !== undefined,
      );
      if (extra.length)
        throw new ConflictError(
          `"${current.name}" comes from config/projects/${current.projectSlug}.yaml; edit the file and reload projects (only "active" can be changed here)`,
          { fields: extra },
        );
    }
    const config = await this.projects.getConfig(current.projectSlug);
    const input = this.normalize({ ...current, ...stripUndefined(write) }, write, config);
    if (input.name !== current.name && (await this.profiles.findByName(current.projectSlug, input.name)))
      throw new ConflictError(
        `A search profile named "${input.name}" already exists in ${current.projectSlug}`,
      );
    const updated = await this.tx.run(async (tx) => {
      const p = await this.profiles.update(id, input, tx);
      await this.audit.record(
        {
          actor,
          action: "search_profile.updated",
          entityType: "SearchProfile",
          entityId: id,
          before: current,
          after: p,
        },
        tx,
      );
      await this.outbox.record(tx, searchProfileChanged(id, p.projectSlug, actor));
      return p;
    });
    return this.view(updated);
  }

  /**
   * Mirrors a project's YAML profiles: creates new ones, updates changed ones (keeping the app's `active`
   * toggle) and deactivates config profiles that were removed from the file. Never touches app-created profiles.
   */
  async syncProject(projectSlug: string): Promise<void> {
    let config: ProjectConfig;
    try {
      config = await this.projects.getConfig(projectSlug);
    } catch (err) {
      this.logger.warn(`Search profile sync skipped for ${projectSlug}: ${(err as Error).message}`);
      return;
    }
    const existing = await this.profiles.listByProject(projectSlug);
    const seen = new Set<string>();
    for (const cp of config.search_profiles) {
      let input: SearchProfileInput;
      try {
        input = this.fromConfig(cp, config);
      } catch (err) {
        this.logger.error(
          `Search profile "${cp.name}" in ${projectSlug} is invalid: ${(err as Error).message}`,
        );
        continue;
      }
      seen.add(input.name);
      const match = existing.find((p) => p.name === input.name);
      if (match?.source === "ui") {
        this.logger.warn(
          `Search profile "${input.name}" in ${projectSlug} exists in the app; YAML version ignored`,
        );
        continue;
      }
      if (match && sameDefinition(match, input)) continue;
      await this.tx.run(async (tx) => {
        const p = match
          ? await this.profiles.update(match.id, { ...input, active: match.active }, tx)
          : await this.profiles.create({ ...input, projectSlug, source: "config" }, tx);
        await this.audit.record(
          {
            actor: "system",
            action: match ? "search_profile.config_updated" : "search_profile.config_created",
            entityType: "SearchProfile",
            entityId: p.id,
            ...(match ? { before: match } : {}),
            after: p,
          },
          tx,
        );
        await this.outbox.record(tx, searchProfileChanged(p.id, projectSlug, null));
      });
    }
    for (const gone of existing.filter((p) => p.source === "config" && p.active && !seen.has(p.name))) {
      await this.tx.run(async (tx) => {
        await this.profiles.update(gone.id, { active: false }, tx);
        await this.audit.record(
          {
            actor: "system",
            action: "search_profile.config_removed",
            entityType: "SearchProfile",
            entityId: gone.id,
            before: { active: true },
            after: { active: false },
          },
          tx,
        );
        await this.outbox.record(tx, searchProfileChanged(gone.id, projectSlug, null));
      });
    }
  }

  view(p: SearchProfile): SearchProfileView {
    const scheduleActive =
      p.active && p.schedule !== null && this.providers.config.discovery.schedules_enabled;
    let nextRunAt: Date | null = null;
    if (scheduleActive && p.schedule)
      nextRunAt = cronParser
        .parseExpression(p.schedule, { utc: true, currentDate: this.now() })
        .next()
        .toDate();
    return { ...p, scheduleActive, nextRunAt };
  }

  private fromConfig(cp: ConfigProfile, config: ProjectConfig): SearchProfileInput {
    const loc = cp.locations;
    return normalizeProfileInput(
      {
        name: cp.name,
        queries: cp.queries,
        locations: loc.source === "metro_list" ? this.locations.resolve(loc.list) : loc.values,
        locationSource: loc.source === "metro_list" ? `metro_list:${loc.list}` : "explicit",
        segments: [],
        excludeDomains: cp.exclude_domains,
        provider: null,
        schedule: cp.schedule,
        maxResultsPerQuery: cp.max_results_per_query,
        freshnessDays: cp.freshness_days,
        active: true,
      },
      { providers: this.registry.names(), segments: config.segments },
    );
  }

  private normalize(
    base: SearchProfileInput,
    write: ProfileWrite,
    config: ProjectConfig,
  ): SearchProfileInput {
    let next = { ...base };
    if (write.locationList) {
      try {
        next = {
          ...next,
          locations: this.locations.resolve(write.locationList),
          locationSource: `metro_list:${write.locationList}`,
        };
      } catch (err) {
        if (err instanceof ConfigError) throw new ConflictError(err.message, err.details);
        throw err;
      }
    } else if (write.locations !== undefined) {
      next = { ...next, locations: write.locations, locationSource: "explicit" };
    }
    const normalized = normalizeProfileInput(
      {
        name: next.name,
        queries: next.queries,
        locations: next.locations,
        locationSource: next.locationSource,
        segments: next.segments,
        excludeDomains: next.excludeDomains,
        provider: next.provider,
        schedule: next.schedule,
        maxResultsPerQuery: next.maxResultsPerQuery,
        freshnessDays: next.freshnessDays,
        active: next.active,
      },
      { providers: this.registry.names(), segments: config.segments },
    );
    return normalized;
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function sameDefinition(p: SearchProfile, i: SearchProfileInput): boolean {
  const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, k) => x === b[k]);
  return (
    eq(p.queries, i.queries) &&
    eq(p.locations, i.locations) &&
    p.locationSource === i.locationSource &&
    eq(p.excludeDomains, i.excludeDomains) &&
    eq(p.segments, i.segments) &&
    p.provider === i.provider &&
    p.schedule === i.schedule &&
    p.maxResultsPerQuery === i.maxResultsPerQuery &&
    p.freshnessDays === i.freshnessDays
  );
}
