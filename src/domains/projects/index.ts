export { ProjectsModule } from "./projects.module.js";
export { ProjectsService } from "./services/projects.service.js";
export type { ProjectView } from "./domain/project.js";
export {
  jobAdapterSchema,
  type JobAdapterConfig,
  type ProjectConfig,
} from "./domain/project-config.schema.js";
export {
  PROJECT_CONFIG_CHANGED,
  type ProjectConfigChangedPayload,
} from "./events/project-config-changed.event.js";
