import { Module } from "@nestjs/common";

/**
 * Bounded context: data-exchange. Exports, imports, Google Sheets, extension captures (Phases 5-8).
 * See docs/agent/analysis/domain-design.md. Other contexts import only from ./index.ts.
 */
@Module({})
export class DataExchangeModule {}
