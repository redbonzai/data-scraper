import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ProjectsModule } from "@domains/projects";
import { SearchProviderRegistry } from "./adapters/search-provider.registry.js";
import { SearchProfilesController, SearchRunsController } from "./controllers/discovery.controller.js";
import { SEARCH_PROFILE_REPOSITORY, SEARCH_RUN_REPOSITORY, SEARCH_RUNS_QUEUE } from "./discovery.tokens.js";
import { PrismaSearchProfileRepository } from "./infrastructure/prisma-search-profile.repository.js";
import { PrismaSearchRunRepository } from "./infrastructure/prisma-search-run.repository.js";
import { SearchProfilesService } from "./services/search-profiles.service.js";
import { SearchRunExecutor } from "./services/search-run-executor.service.js";
import { SearchRunsProcessor } from "./services/search-runs.processor.js";
import { SearchRunsService } from "./services/search-runs.service.js";
import { SearchSchedulesService } from "./services/search-schedules.service.js";

const shared = [
  { provide: SEARCH_PROFILE_REPOSITORY, useClass: PrismaSearchProfileRepository },
  { provide: SEARCH_RUN_REPOSITORY, useClass: PrismaSearchRunRepository },
  SearchProviderRegistry,
  SearchProfilesService,
  SearchRunsService,
];

/**
 * Bounded context: discovery. Search profiles (from YAML or the app), runs of (query × location) searches,
 * triaged hits. Publishes SearchHitAccepted. See docs/agent/analysis/domain-design.md.
 */
@Module({
  imports: [ProjectsModule, BullModule.registerQueue({ name: SEARCH_RUNS_QUEUE })],
  controllers: [SearchProfilesController, SearchRunsController],
  providers: shared,
  exports: shared,
})
export class DiscoveryModule {}

/** Worker-only part of discovery: run execution, cron schedules, restart recovery. */
@Module({
  imports: [DiscoveryModule, ProjectsModule, BullModule.registerQueue({ name: SEARCH_RUNS_QUEUE })],
  providers: [SearchRunExecutor, SearchRunsProcessor, SearchSchedulesService],
})
export class DiscoveryWorkerModule {}
