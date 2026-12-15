import { Module } from "@nestjs/common";
import { EnrichmentController } from "./controllers/enrichment.controller.js";
import { ENRICHMENT_LOOKUP_REPOSITORY } from "./enrichment.tokens.js";
import { PrismaEnrichmentLookupRepository } from "./infrastructure/prisma-enrichment-lookup.repository.js";
import { EnrichmentService } from "./services/enrichment.service.js";

const shared = [
  { provide: ENRICHMENT_LOOKUP_REPOSITORY, useClass: PrismaEnrichmentLookupRepository },
  EnrichmentService,
];

/**
 * Bounded context: enrichment. People-data providers (Apollo now; more in Phase 10), with a lookup cache that is
 * also the ledger of credits spent, and a monthly credit cap. Other contexts import only from ./index.ts.
 */
@Module({ controllers: [EnrichmentController], providers: shared, exports: shared })
export class EnrichmentModule {}
