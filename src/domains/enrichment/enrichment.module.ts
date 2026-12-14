import { Module } from "@nestjs/common";

/**
 * Bounded context: enrichment. Third-party enrichment providers (Phase 10).
 * See docs/agent/analysis/domain-design.md. Other contexts import only from ./index.ts.
 */
@Module({})
export class EnrichmentModule {}
