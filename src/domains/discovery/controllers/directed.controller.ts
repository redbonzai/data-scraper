import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { CurrentAdmin, SuperAdmin, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { DirectedRun, TargetSource } from "../domain/target-source.js";
import {
  CreateTargetSourceDto,
  ListDirectedRunsQuery,
  SourceTermsDto,
  UpdateTargetSourceDto,
} from "../dto/directed.dto.js";
import { DirectedRunsService } from "../services/directed-runs.service.js";
import { TargetSourcesService } from "../services/target-sources.service.js";

@Controller({ version: "1" })
export class DirectedSearchesController {
  constructor(
    private readonly sources: TargetSourcesService,
    private readonly runs: DirectedRunsService,
  ) {}

  @Get("projects/:slug/target-sources")
  list(@Param("slug") slug: string): Promise<TargetSource[]> {
    return this.sources.list(slug);
  }

  @Post("projects/:slug/target-sources")
  create(
    @Param("slug") slug: string,
    @Body() body: CreateTargetSourceDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<TargetSource> {
    return this.sources.create(slug, body, admin.email);
  }

  @Get("target-sources/:id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<TargetSource> {
    return this.sources.require(id);
  }

  @Patch("target-sources/:id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateTargetSourceDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<TargetSource> {
    return this.sources.update(id, body, admin.email);
  }

  @Post("target-sources/:id/check")
  @HttpCode(202)
  check(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<TargetSource> {
    return this.sources.requestSurvey(id, admin.email);
  }

  @Put("target-sources/:id/terms")
  @SuperAdmin()
  terms(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: SourceTermsDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<TargetSource> {
    return this.sources.setTerms(id, { status: body.status, note: body.note ?? null }, admin.email);
  }

  @Post("target-sources/:id/runs")
  @HttpCode(202)
  async run(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<DirectedRun> {
    return (await this.runs.start(id, "manual", admin.email))!;
  }

  @Get("directed-runs")
  listRuns(@Query() q: ListDirectedRunsQuery): Promise<PaginatedResult<DirectedRun>> {
    return this.runs.list(
      {
        ...(q.projectSlug ? { projectSlug: q.projectSlug } : {}),
        ...(q.sourceId ? { sourceId: q.sourceId } : {}),
      },
      q.page,
      q.pageSize,
    );
  }
}
