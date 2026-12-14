import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { CurrentAdmin, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { SearchHitView, SearchRun } from "../domain/search-run.js";
import {
  CreateSearchProfileDto,
  ListSearchHitsQuery,
  ListSearchRunsQuery,
  UpdateSearchProfileDto,
} from "../dto/discovery.dto.js";
import { SearchProfilesService, type SearchProfileView } from "../services/search-profiles.service.js";
import { SearchRunsService } from "../services/search-runs.service.js";

@Controller({ version: "1" })
export class SearchProfilesController {
  constructor(
    private readonly profiles: SearchProfilesService,
    private readonly runs: SearchRunsService,
  ) {}

  @Get("projects/:slug/search-profiles")
  list(@Param("slug") slug: string): Promise<SearchProfileView[]> {
    return this.profiles.list(slug);
  }

  @Post("projects/:slug/search-profiles")
  create(
    @Param("slug") slug: string,
    @Body() body: CreateSearchProfileDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<SearchProfileView> {
    return this.profiles.create(slug, body, admin.email);
  }

  @Get("search-profiles/:id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<SearchProfileView> {
    return this.profiles.get(id);
  }

  @Patch("search-profiles/:id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateSearchProfileDto,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<SearchProfileView> {
    return this.profiles.update(id, body, admin.email);
  }

  @Post("search-profiles/:id/runs")
  @HttpCode(202)
  async run(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<SearchRun> {
    return (await this.runs.start(id, "manual", admin.email))!;
  }
}

@Controller({ path: "search-runs", version: "1" })
export class SearchRunsController {
  constructor(private readonly runs: SearchRunsService) {}

  @Get()
  list(@Query() q: ListSearchRunsQuery): Promise<PaginatedResult<SearchRun>> {
    return this.runs.list(
      {
        ...(q.projectSlug ? { projectSlug: q.projectSlug } : {}),
        ...(q.profileId ? { profileId: q.profileId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      q.page,
      q.pageSize,
    );
  }

  @Get(":id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<SearchRun> {
    return this.runs.get(id);
  }

  @Get(":id/hits")
  hits(
    @Param("id", ParseUUIDPipe) id: string,
    @Query() q: ListSearchHitsQuery,
  ): Promise<PaginatedResult<SearchHitView>> {
    return this.runs.hits(id, q.decision, q.page, q.pageSize);
  }
}
