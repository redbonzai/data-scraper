import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { CrawlingModule } from "@domains/crawling";
import { BackfillController } from "./controllers/backfill.controller.js";
import { ExtractionController } from "./controllers/extraction.controller.js";
import { EXTRACTION_BACKFILL_QUEUE, EXTRACTION_REPOSITORY } from "./extraction.tokens.js";
import { PrismaExtractionRepository } from "./infrastructure/prisma-extraction.repository.js";
import { BackfillService } from "./services/backfill.service.js";
import { ExtractionService } from "./services/extraction.service.js";
import { PageExtractionsHandler } from "./services/page-extractions.handler.js";
import { ReadSiteProcessor } from "./services/read-site.processor.js";

const shared = [
  { provide: EXTRACTION_REPOSITORY, useClass: PrismaExtractionRepository },
  ExtractionService,
  BackfillService,
];

/**
 * Bounded context: extraction. Findings with evidence from fetched pages (rule-based now; LLM in Phase 4b), and the
 * backfill that brings known sites up to date without searching again. Consumes PageFetched; publishes
 * FindingsExtracted. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [CrawlingModule, BullModule.registerQueue({ name: EXTRACTION_BACKFILL_QUEUE })],
  controllers: [ExtractionController, BackfillController],
  providers: shared,
  exports: shared,
})
export class ExtractionModule {}

/** Worker-only part of extraction: the PageFetched handler and the backfill read queue. */
@Module({ imports: [ExtractionModule], providers: [PageExtractionsHandler, ReadSiteProcessor] })
export class ExtractionWorkerModule {}
