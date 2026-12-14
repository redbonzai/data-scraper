import type { Tx } from "@core/database";
import type { Project, ProjectConfigVersion } from "../domain/project.js";
import type { ProjectConfig } from "../domain/project-config.schema.js";

export interface SaveVersionInput {
  slug: string;
  config: ProjectConfig;
  yaml: string;
  hash: string;
  diff: string | null;
  at: Date;
}

export abstract class ProjectRepository {
  abstract findAll(): Promise<Project[]>;
  abstract findBySlug(slug: string, tx?: Tx): Promise<Project | null>;
  abstract latestYaml(projectId: string, tx?: Tx): Promise<string | null>;
  /** Creates the project or bumps its version, storing the new YAML text. */
  abstract saveVersion(input: SaveVersionInput, tx: Tx): Promise<Project>;
  abstract listVersions(
    projectId: string,
    skip: number,
    take: number,
  ): Promise<{ rows: ProjectConfigVersion[]; total: number }>;
  abstract latestVersion(projectId: string): Promise<ProjectConfigVersion | null>;
}
