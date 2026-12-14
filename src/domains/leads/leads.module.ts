import { Module } from "@nestjs/common";

/**
 * Bounded context: leads. Companies, contacts, contact points, hiring signals (Phase 4).
 * See docs/agent/analysis/domain-design.md. Other contexts import only from ./index.ts.
 */
@Module({})
export class LeadsModule {}
