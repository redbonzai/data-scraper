import { Module } from "@nestjs/common";
import { ComplianceModule } from "@domains/compliance";
import { CrawlingModule } from "@domains/crawling";
import { ExtractionModule } from "@domains/extraction";
import { ProjectsModule } from "@domains/projects";
import { LeadsController } from "./controllers/leads.controller.js";
import { PrismaLeadRepository } from "./infrastructure/prisma-lead.repository.js";
import { LEAD_REPOSITORY } from "./leads.tokens.js";
import { LeadsHandlers } from "./services/leads.handlers.js";
import { LeadsService } from "./services/leads.service.js";

const shared = [{ provide: LEAD_REPOSITORY, useClass: PrismaLeadRepository }, LeadsService];

/**
 * Bounded context: leads. Companies, their contact points, locations, hiring signals and people, built from
 * extraction findings under the compliance region policy. Consumes FindingsExtracted and SuppressionAdded.
 * Other contexts import only from ./index.ts.
 */
@Module({
  imports: [CrawlingModule, ExtractionModule, ComplianceModule, ProjectsModule],
  controllers: [LeadsController],
  providers: shared,
  exports: shared,
})
export class LeadsModule {}

/** Worker-only part of leads: the event handlers. */
@Module({ imports: [LeadsModule], providers: [LeadsHandlers] })
export class LeadsWorkerModule {}
