import { Controller, Get, Query } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Max, Min } from "class-validator";
import { SuperAdmin } from "../auth/decorators.js";
import type { PaginatedResult } from "../types.js";
import { AuditService, type AuditEntry } from "./audit.service.js";

export class AuditQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() actor?: string;
}

@Controller({ path: "audit-log", version: "1" })
export class AuditLogController {
  constructor(private readonly audit: AuditService) {}

  @SuperAdmin()
  @Get()
  list(@Query() q: AuditQueryDto): Promise<PaginatedResult<AuditEntry>> {
    return this.audit.list(q);
  }
}
