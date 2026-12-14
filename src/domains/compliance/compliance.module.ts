import { Module } from "@nestjs/common";
import { SUPPRESSION_REPOSITORY } from "./compliance.tokens.js";
import { SuppressionsController } from "./controllers/suppressions.controller.js";
import { PrismaSuppressionRepository } from "./infrastructure/prisma-suppression.repository.js";
import { SuppressionsService } from "./services/suppressions.service.js";

const shared = [
  { provide: SUPPRESSION_REPOSITORY, useClass: PrismaSuppressionRepository },
  SuppressionsService,
];

/**
 * Bounded context: compliance. Region policy (Decision 0006) and the suppression list. Publishes SuppressionAdded.
 * Other contexts import only from ./index.ts.
 */
@Module({ controllers: [SuppressionsController], providers: shared, exports: shared })
export class ComplianceModule {}
