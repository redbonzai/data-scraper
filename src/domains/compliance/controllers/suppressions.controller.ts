import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { CurrentAdmin, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { Suppression } from "../domain/suppression.js";
import { CreateSuppressionDto, ListSuppressionsQuery } from "../dto/compliance.dto.js";
import { SuppressionsService } from "../services/suppressions.service.js";

@Controller({ path: "suppressions", version: "1" })
export class SuppressionsController {
  constructor(private readonly suppressions: SuppressionsService) {}

  @Get()
  list(@Query() q: ListSuppressionsQuery): Promise<PaginatedResult<Suppression>> {
    return this.suppressions.list(
      { ...(q.kind ? { kind: q.kind } : {}), ...(q.q ? { q: q.q } : {}) },
      q.page,
      q.pageSize,
    );
  }

  @Post()
  create(@Body() body: CreateSuppressionDto, @CurrentAdmin() admin: CurrentAdminUser): Promise<Suppression> {
    return this.suppressions.create(body, admin.email);
  }
}
