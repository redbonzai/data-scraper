import { Module } from "@nestjs/common";

/**
 * Bounded context: compliance. Region policy, suppression, retention (Phase 4).
 * See docs/agent/analysis/domain-design.md. Other contexts import only from ./index.ts.
 */
@Module({})
export class ComplianceModule {}
