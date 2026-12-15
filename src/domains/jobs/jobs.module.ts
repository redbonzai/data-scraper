import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ComplianceModule } from "@domains/compliance";
import { EnrichmentModule } from "@domains/enrichment";
import { LeadsModule } from "@domains/leads";
import { ProjectsModule } from "@domains/projects";
import { JobPostingsController } from "./controllers/job-postings.controller.js";
import { PrismaHiringContactRepository } from "./infrastructure/prisma-hiring-contact.repository.js";
import { PrismaJobPostingRepository } from "./infrastructure/prisma-job-posting.repository.js";
import { HIRING_CONTACT_REPOSITORY, HIRING_CONTACTS_QUEUE, JOB_POSTING_REPOSITORY } from "./jobs.tokens.js";
import { HiringContactsProcessor } from "./services/hiring-contacts.processor.js";
import { HiringContactsService } from "./services/hiring-contacts.service.js";
import { JobPostingsService } from "./services/job-postings.service.js";
import { JobsHandlers } from "./services/jobs.handlers.js";

const shared = [
  { provide: JOB_POSTING_REPOSITORY, useClass: PrismaJobPostingRepository },
  { provide: HIRING_CONTACT_REPOSITORY, useClass: PrismaHiringContactRepository },
  JobPostingsService,
  HiringContactsService,
];

/**
 * Bounded context: jobs. Openings found by directed searches, with the freshness rule, and the hiring contact for
 * each fresh one (Task 5.3). Consumes JobPostingFound and SuppressionAdded. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [
    ProjectsModule,
    LeadsModule,
    ComplianceModule,
    EnrichmentModule,
    BullModule.registerQueue({ name: HIRING_CONTACTS_QUEUE }),
  ],
  controllers: [JobPostingsController],
  providers: shared,
  exports: shared,
})
export class JobsModule {}

/** Worker-only part of jobs: the event handlers. */
@Module({ imports: [JobsModule], providers: [JobsHandlers, HiringContactsProcessor] })
export class JobsWorkerModule {}
