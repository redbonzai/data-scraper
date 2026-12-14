import { Module } from "@nestjs/common";
import { CrawlingModule } from "@domains/crawling";
import { ExtractionController } from "./controllers/extraction.controller.js";
import { EXTRACTION_REPOSITORY } from "./extraction.tokens.js";
import { PrismaExtractionRepository } from "./infrastructure/prisma-extraction.repository.js";
import { ExtractionService } from "./services/extraction.service.js";
import { PageExtractionsHandler } from "./services/page-extractions.handler.js";

const shared = [{ provide: EXTRACTION_REPOSITORY, useClass: PrismaExtractionRepository }, ExtractionService];

/**
 * Bounded context: extraction. Findings with evidence from fetched pages (rule-based now; LLM in Phase 4b).
 * Consumes PageFetched; publishes FindingsExtracted. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [CrawlingModule],
  controllers: [ExtractionController],
  providers: shared,
  exports: shared,
})
export class ExtractionModule {}

/** Worker-only part of extraction: the PageFetched handler. */
@Module({ imports: [ExtractionModule], providers: [PageExtractionsHandler] })
export class ExtractionWorkerModule {}
