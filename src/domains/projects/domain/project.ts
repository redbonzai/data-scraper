import type { ProjectConfig } from "./project-config.schema.js";

export interface Project {
  id: string;
  slug: string;
  name: string;
  connector: string;
  enabled: boolean;
  configVersion: number;
  configHash: string;
  config: ProjectConfig;
  loadedAt: Date;
}

export interface ProjectConfigVersion {
  version: number;
  hash: string;
  yaml: string;
  diff: string | null;
  loadedAt: Date;
}

/** Public view used by the API (contract schema `Project`). */
export interface ProjectView {
  id: string;
  slug: string;
  name: string;
  connector: string;
  enabled: boolean;
  configVersion: number;
  configHash: string;
  segments: string[];
  regions: { code: string; enabled: boolean; personalData: "full" | "generic_inboxes_only" }[];
  loadedAt: Date;
}

export function toProjectView(p: Project): ProjectView {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    connector: p.connector,
    enabled: p.enabled,
    configVersion: p.configVersion,
    configHash: p.configHash,
    segments: p.config.segments,
    regions: p.config.regions.map((r) => ({
      code: r.code,
      enabled: r.enabled,
      personalData: r.personal_data,
    })),
    loadedAt: p.loadedAt,
  };
}
