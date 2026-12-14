import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import type { Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { PROJECT_CONFIG_CHANGED, type ProjectConfigChangedPayload } from "@domains/projects";
import { SEARCH_PROFILE_REPOSITORY, SEARCH_RUNS_QUEUE } from "../discovery.tokens.js";
import type { SearchProfile } from "../domain/search-profile.js";
import { SEARCH_PROFILE_CHANGED, type SearchProfileChangedPayload } from "../events/discovery.events.js";
import { SearchProfileRepository } from "../repositories/search-profile.repository.js";
import { SearchProfilesService } from "./search-profiles.service.js";
import { SCHEDULED_JOB, SearchRunsService, type ScheduledJobData } from "./search-runs.service.js";

const schedulerId = (profileId: string) => `profile-${profileId}`;

/**
 * Worker only. Keeps one BullMQ job scheduler per scheduled profile (cron in UTC), follows YAML changes, and
 * re-queues runs that were interrupted by a restart.
 */
@Injectable()
export class SearchSchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SearchSchedulesService.name);

  constructor(
    @Inject(SEARCH_PROFILE_REPOSITORY) private readonly profiles: SearchProfileRepository,
    private readonly profileService: SearchProfilesService,
    private readonly runs: SearchRunsService,
    private readonly providers: ProvidersConfigService,
    @InjectQueue(SEARCH_RUNS_QUEUE) private readonly queue: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.syncAll();
    await this.runs.recoverUnfinished();
  }

  async syncAll(): Promise<void> {
    const profiles = await this.profiles.listAll();
    const wanted = new Set(profiles.filter((p) => this.wants(p)).map((p) => schedulerId(p.id)));
    for (const s of await this.queue.getJobSchedulers()) {
      const id = s.key;
      if (id && !wanted.has(id)) await this.queue.removeJobScheduler(id);
    }
    for (const p of profiles) await this.sync(p);
    if (!this.providers.config.discovery.schedules_enabled && profiles.some((p) => p.schedule && p.active))
      this.logger.log("Search schedules are off (providers.yaml discovery.schedules_enabled: false)");
  }

  async sync(p: SearchProfile): Promise<void> {
    const id = schedulerId(p.id);
    if (!this.wants(p)) {
      await this.queue.removeJobScheduler(id);
      return;
    }
    await this.queue.upsertJobScheduler(
      id,
      { pattern: p.schedule!, tz: "UTC" },
      {
        name: SCHEDULED_JOB,
        data: { profileId: p.id } satisfies ScheduledJobData,
        opts: { removeOnComplete: 100, removeOnFail: 100 },
      },
    );
  }

  @OnDomainEvent(SEARCH_PROFILE_CHANGED)
  async onProfileChanged(event: DomainEvent<SearchProfileChangedPayload>): Promise<void> {
    const p = await this.profiles.findById(event.payload.profileId);
    if (p) await this.sync(p);
    else await this.queue.removeJobScheduler(schedulerId(event.payload.profileId));
  }

  /** YAML reloads change config profiles; mirror them (which emits SearchProfileChanged per changed profile). */
  @OnDomainEvent(PROJECT_CONFIG_CHANGED)
  async onProjectConfigChanged(event: DomainEvent<ProjectConfigChangedPayload>): Promise<void> {
    await this.profileService.syncProject(event.payload.slug);
  }

  private wants(p: SearchProfile): boolean {
    return this.providers.config.discovery.schedules_enabled && p.active && p.schedule !== null;
  }
}
