import type { Project as ProjectRow } from "@core/database/prisma-client";
import type { Project } from "../domain/project.js";
import type { ProjectConfig } from "../domain/project-config.schema.js";

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    connector: row.connector,
    enabled: row.enabled,
    configVersion: row.configVersion,
    configHash: row.configHash,
    config: row.config as unknown as ProjectConfig,
    loadedAt: row.loadedAt,
  };
}
