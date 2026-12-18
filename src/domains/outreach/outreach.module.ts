import { Module } from "@nestjs/common";
import { ComplianceModule } from "@domains/compliance";
import { JobsModule } from "@domains/jobs";
import { LeadsModule } from "@domains/leads";
import { ProjectsModule } from "@domains/projects";
import { CampaignsController } from "./controllers/campaigns.controller.js";
import { DraftsController } from "./controllers/drafts.controller.js";
import { PublicLinksController } from "./controllers/public-links.controller.js";
import { PrismaOutreachRepository } from "./infrastructure/prisma-outreach.repository.js";
import { OUTREACH_CLOCK, OUTREACH_REPOSITORY } from "./outreach.tokens.js";
import { CallsService } from "./services/calls.service.js";
import { CampaignsService } from "./services/campaigns.service.js";
import { DraftsService } from "./services/drafts.service.js";
import { OutreachLinksService } from "./services/links.service.js";
import { PublicLinksService } from "./services/public-links.service.js";

const shared = [
  { provide: OUTREACH_REPOSITORY, useClass: PrismaOutreachRepository },
  { provide: OUTREACH_CLOCK, useValue: () => new Date() },
  OutreachLinksService,
  CampaignsService,
  DraftsService,
  CallsService,
  PublicLinksService,
];

/**
 * Bounded context: outreach. One-to-one B2B email to hiring contacts of fresh postings (Decision 0013): campaigns,
 * drafts a person approves, the call list, the A/B test, and the public unsubscribe and media-kit links.
 * Sending through Gmail is Task 5.5. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [ProjectsModule, JobsModule, LeadsModule, ComplianceModule],
  controllers: [CampaignsController, DraftsController, PublicLinksController],
  providers: shared,
  exports: shared,
})
export class OutreachModule {}
