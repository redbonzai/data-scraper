import { Inject, Injectable } from "@nestjs/common";
import { NotFoundError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import {
  toProjectView,
  type Project,
  type ProjectConfigVersion,
  type ProjectView,
} from "../domain/project.js";
import { PROJECT_REPOSITORY } from "../projects.tokens.js";
import { ProjectRepository } from "../repositories/project.repository.js";

/** Read side of the projects context; also the public query service other contexts use. */
@Injectable()
export class ProjectsService {
  constructor(@Inject(PROJECT_REPOSITORY) private readonly projects: ProjectRepository) {}

  async list(): Promise<ProjectView[]> {
    return (await this.projects.findAll()).map(toProjectView);
  }

  async get(slug: string): Promise<ProjectView> {
    return toProjectView(await this.require(slug));
  }

  /** Full typed config for other contexts (search profiles, pipelines, relevance). */
  async getConfig(slug: string): Promise<Project["config"]> {
    return (await this.require(slug)).config;
  }

  async activeConfig(slug: string): Promise<ProjectConfigVersion> {
    const p = await this.require(slug);
    const v = await this.projects.latestVersion(p.id);
    if (!v) throw new NotFoundError("ProjectConfigVersion", slug);
    return v;
  }

  async versions(
    slug: string,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<ProjectConfigVersion>> {
    const p = await this.require(slug);
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.projects.listVersions(p.id, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  private async require(slug: string): Promise<Project> {
    const p = await this.projects.findBySlug(slug);
    if (!p) throw new NotFoundError("Project", slug);
    return p;
  }
}
