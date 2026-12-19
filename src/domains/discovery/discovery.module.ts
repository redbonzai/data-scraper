import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ProjectsModule } from "@domains/projects";
import { JobSourceRegistry } from "./adapters/job-source.registry.js";
import { JobSourceDetector } from "./services/job-source-detector.service.js";
import { SearchProviderRegistry } from "./adapters/search-provider.registry.js";
import { DirectedSearchesController } from "./controllers/directed.controller.js";
import { SearchProfilesController, SearchRunsController } from "./controllers/discovery.controller.js";
import {
  DIRECTED_RUN_REPOSITORY,
  DIRECTED_SEARCHES_QUEUE,
  SEARCH_PROFILE_REPOSITORY,
  SEARCH_RUN_REPOSITORY,
  SEARCH_RUNS_QUEUE,
  TARGET_SOURCE_REPOSITORY,
} from "./discovery.tokens.js";
import { PrismaDirectedRunRepository } from "./infrastructure/prisma-directed-run.repository.js";
import { PrismaSearchProfileRepository } from "./infrastructure/prisma-search-profile.repository.js";
import { PrismaSearchRunRepository } from "./infrastructure/prisma-search-run.repository.js";
import { PrismaTargetSourceRepository } from "./infrastructure/prisma-target-source.repository.js";
import { DirectedRunExecutor } from "./services/directed-run-executor.service.js";
import { DirectedRunsService } from "./services/directed-runs.service.js";
import { DirectedSearchesProcessor } from "./services/directed-searches.processor.js";
import { SearchProfilesService } from "./services/search-profiles.service.js";
import { SearchRunExecutor } from "./services/search-run-executor.service.js";
import { SearchRunsProcessor } from "./services/search-runs.processor.js";
import { SearchRunsService } from "./services/search-runs.service.js";
import { SearchSchedulesService } from "./services/search-schedules.service.js";
import { SourceSurveyService } from "./services/source-survey.service.js";
import { TargetSourcesService } from "./services/target-sources.service.js";

const shared = [
  { provide: SEARCH_PROFILE_REPOSITORY, useClass: PrismaSearchProfileRepository },
  { provide: SEARCH_RUN_REPOSITORY, useClass: PrismaSearchRunRepository },
  SearchProviderRegistry,
  SearchProfilesService,
  SearchRunsService,
  { provide: TARGET_SOURCE_REPOSITORY, useClass: PrismaTargetSourceRepository },
  { provide: DIRECTED_RUN_REPOSITORY, useClass: PrismaDirectedRunRepository },
  JobSourceRegistry,
  JobSourceDetector,
  TargetSourcesService,
  DirectedRunsService,
];

const queues = [
  BullModule.registerQueue({ name: SEARCH_RUNS_QUEUE }),
  BullModule.registerQueue({ name: DIRECTED_SEARCHES_QUEUE }),
];

/**
 * Bounded context: discovery. Search profiles (from YAML or the app), runs of (query × location) searches,
 * triaged hits; and target sources (named employers and job boards) read by directed searches. Publishes
 * SearchHitAccepted and JobPostingFound. See docs/agent/analysis/domain-design.md.
 */
@Module({
  imports: [ProjectsModule, ...queues],
  controllers: [SearchProfilesController, SearchRunsController, DirectedSearchesController],
  providers: shared,
  exports: shared,
})
export class DiscoveryModule {}

/** Worker-only part of discovery: run execution, source checks, cron schedules, restart recovery. */
@Module({
  imports: [DiscoveryModule, ProjectsModule, ...queues],
  providers: [
    SearchRunExecutor,
    SearchRunsProcessor,
    SearchSchedulesService,
    SourceSurveyService,
    DirectedRunExecutor,
    DirectedSearchesProcessor,
  ],
})
export class DiscoveryWorkerModule {}
