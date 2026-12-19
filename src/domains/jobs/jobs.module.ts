import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ComplianceModule } from "@domains/compliance";
import { CrawlingModule } from "@domains/crawling";
import { DiscoveryModule } from "@domains/discovery";
import { EnrichmentModule } from "@domains/enrichment";
import { LeadsModule } from "@domains/leads";
import { ProjectsModule } from "@domains/projects";
import { CompanyJobsController } from "./controllers/company-jobs.controller.js";
import { JobPostingsController } from "./controllers/job-postings.controller.js";
import { PrismaCompanyJobReadRepository } from "./infrastructure/prisma-company-job-read.repository.js";
import { PrismaHiringContactRepository } from "./infrastructure/prisma-hiring-contact.repository.js";
import { PrismaJobPostingRepository } from "./infrastructure/prisma-job-posting.repository.js";
import {
  COMPANY_JOB_READ_REPOSITORY,
  COMPANY_JOBS_QUEUE,
  HIRING_CONTACT_REPOSITORY,
  HIRING_CONTACTS_QUEUE,
  JOB_POSTING_REPOSITORY,
} from "./jobs.tokens.js";
import { CompanyJobsProcessor } from "./services/company-jobs.processor.js";
import { CompanyJobsService } from "./services/company-jobs.service.js";
import { HiringContactsProcessor } from "./services/hiring-contacts.processor.js";
import { HiringContactsService } from "./services/hiring-contacts.service.js";
import { JobPostingsService } from "./services/job-postings.service.js";
import { JobsHandlers } from "./services/jobs.handlers.js";

const shared = [
  { provide: JOB_POSTING_REPOSITORY, useClass: PrismaJobPostingRepository },
  { provide: HIRING_CONTACT_REPOSITORY, useClass: PrismaHiringContactRepository },
  { provide: COMPANY_JOB_READ_REPOSITORY, useClass: PrismaCompanyJobReadRepository },
  JobPostingsService,
  HiringContactsService,
  CompanyJobsService,
];

/**
 * Bounded context: jobs. Openings found by directed searches and read from crawled companies' sites, job boards and
 * Apollo (Task 5.7a), with the freshness rule, and the hiring contact for each fresh one (Task 5.3). Consumes
 * JobPostingFound, SiteCrawled and SuppressionAdded. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [
    ProjectsModule,
    LeadsModule,
    ComplianceModule,
    EnrichmentModule,
    CrawlingModule,
    DiscoveryModule,
    BullModule.registerQueue({ name: HIRING_CONTACTS_QUEUE }, { name: COMPANY_JOBS_QUEUE }),
  ],
  controllers: [JobPostingsController, CompanyJobsController],
  providers: shared,
  exports: shared,
})
export class JobsModule {}

/** Worker-only part of jobs: the event handlers and queue processors. */
@Module({ imports: [JobsModule], providers: [JobsHandlers, HiringContactsProcessor, CompanyJobsProcessor] })
export class JobsWorkerModule {}
