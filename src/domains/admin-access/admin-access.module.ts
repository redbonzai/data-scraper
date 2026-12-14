import { Module } from "@nestjs/common";
import { ACCESS_POLICY } from "@core/auth";
import { ACCESS_RULE_REPOSITORY, ADMIN_USER_REPOSITORY } from "./admin-access.tokens.js";
import { AccessRulesController, AdminUsersController } from "./controllers/access-rules.controller.js";
import { PrismaAccessRuleRepository } from "./infrastructure/prisma-access-rule.repository.js";
import { PrismaAdminUserRepository } from "./infrastructure/prisma-admin-user.repository.js";
import { AccessPolicyService } from "./services/access-policy.service.js";
import { AccessRulesService } from "./services/access-rules.service.js";
import { AdminUsersService } from "./services/admin-users.service.js";

/**
 * Bounded context: admin-access. Access rules (allowed domains + email exceptions) and admin users.
 * Provides core/auth's ACCESS_POLICY. See docs/agent/analysis/domain-design.md.
 */
@Module({
  controllers: [AccessRulesController, AdminUsersController],
  providers: [
    { provide: ACCESS_RULE_REPOSITORY, useClass: PrismaAccessRuleRepository },
    { provide: ADMIN_USER_REPOSITORY, useClass: PrismaAdminUserRepository },
    AccessRulesService,
    {
      provide: AccessPolicyService,
      inject: [AccessRulesService, ADMIN_USER_REPOSITORY],
      useFactory: (r: AccessRulesService, u: PrismaAdminUserRepository) => new AccessPolicyService(r, u),
    },
    { provide: ACCESS_POLICY, useExisting: AccessPolicyService },
    AdminUsersService,
  ],
  exports: [ACCESS_POLICY],
})
export class AdminAccessModule {}
