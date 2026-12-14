import { Global, Module } from "@nestjs/common";
import { AuditLogController } from "./audit-log.controller.js";
import { AuditService } from "./audit.service.js";

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}

/** HTTP surface for the audit log (API process only). */
@Module({ controllers: [AuditLogController] })
export class AuditHttpModule {}
