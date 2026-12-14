import { Module } from "@nestjs/common";
import { ProjectsController } from "./controllers/projects.controller.js";
import { PrismaProjectRepository } from "./infrastructure/prisma-project.repository.js";
import { PROJECT_REPOSITORY } from "./projects.tokens.js";
import { ProjectConfigLoaderService } from "./services/project-config-loader.service.js";
import { ProjectsService } from "./services/projects.service.js";

/**
 * Bounded context: projects. Onboarded sites loaded from config/projects/<slug>.yaml, versioned on change.
 * See docs/agent/analysis/domain-design.md.
 */
@Module({
  controllers: [ProjectsController],
  providers: [
    { provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository },
    ProjectConfigLoaderService,
    ProjectsService,
  ],
  exports: [ProjectsService],
})
export class ProjectsModule {}
