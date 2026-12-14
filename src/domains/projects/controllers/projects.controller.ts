import { Controller, Get, Param, Post, Query } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import { CurrentAdmin, SuperAdmin, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { ProjectConfigVersion, ProjectView } from "../domain/project.js";
import { ProjectConfigLoaderService, type ReloadResult } from "../services/project-config-loader.service.js";
import { ProjectsService } from "../services/projects.service.js";

class VersionsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@Controller({ path: "projects", version: "1" })
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly loader: ProjectConfigLoaderService,
  ) {}

  @Get()
  list(): Promise<ProjectView[]> {
    return this.projects.list();
  }

  @SuperAdmin()
  @Post("reload")
  reload(@CurrentAdmin() admin: CurrentAdminUser): Promise<ReloadResult> {
    return this.loader.reload(admin.email);
  }

  @Get(":slug")
  get(@Param("slug") slug: string): Promise<ProjectView> {
    return this.projects.get(slug);
  }

  @Get(":slug/config")
  config(@Param("slug") slug: string): Promise<ProjectConfigVersion> {
    return this.projects.activeConfig(slug);
  }

  @Get(":slug/config/versions")
  versions(
    @Param("slug") slug: string,
    @Query() q: VersionsQuery,
  ): Promise<PaginatedResult<ProjectConfigVersion>> {
    return this.projects.versions(slug, q.page, q.pageSize);
  }
}
