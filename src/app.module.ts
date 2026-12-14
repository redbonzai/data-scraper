import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AdminAccessModule } from "@domains/admin-access";
import { AuditHttpModule } from "./core/audit/audit.module.js";
import { AuthModule } from "./core/auth/auth.module.js";
import { ConfigHttpModule } from "./core/config/config.module.js";
import { CoreModule } from "./core/core.module.js";
import { GlobalExceptionFilter } from "./core/error/global-exception.filter.js";
import { HealthModule } from "./core/health/health.module.js";
import { DOMAIN_MODULES } from "./domain-modules.js";

/** HTTP API entry point: core + every bounded context's HTTP surface. */
@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    AuthModule.register({ imports: [AdminAccessModule] }),
    HealthModule,
    AuditHttpModule,
    ConfigHttpModule,
    ...DOMAIN_MODULES,
  ],
  providers: [
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
