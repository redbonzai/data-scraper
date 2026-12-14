import { createDomainEvent, type DomainEvent } from "@core/database";
import type { Project } from "../domain/project.js";

export const PROJECT_CONFIG_CHANGED = "ProjectConfigChanged";
export type ProjectConfigChangedPayload = {
  slug: string;
  version: number;
  hash: string;
  enabled: boolean;
  actor: string | null;
};

export function projectConfigChanged(
  p: Project,
  actor: string | null,
): DomainEvent<ProjectConfigChangedPayload> {
  return createDomainEvent(PROJECT_CONFIG_CHANGED, "Project", p.id, {
    slug: p.slug,
    version: p.configVersion,
    hash: p.configHash,
    enabled: p.enabled,
    actor,
  });
}
