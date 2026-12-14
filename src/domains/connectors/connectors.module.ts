import { Module } from "@nestjs/common";

/**
 * Bounded context: connectors. Project-site anti-corruption layer: accounts, products, checkout links (Phase 9).
 * See docs/agent/analysis/domain-design.md. Other contexts import only from ./index.ts.
 */
@Module({})
export class ConnectorsModule {}
