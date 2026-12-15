import type { NestExpressApplication } from "@nestjs/platform-express";
import { PrismaService } from "@core/database";
import { truncateAllTables } from "./truncate";

/** Truncates everything, then re-runs the bootstrap seeding (access rules + project config). */
export async function resetDatabase(app: NestExpressApplication): Promise<void> {
  await truncateAllTables(app.get(PrismaService));
  // Imported lazily: loading these modules evaluates ConfigModule.forRoot, which must see the test env.
  const { AccessRulesService } =
    await import("../../src/domains/admin-access/services/access-rules.service.js");
  const { ProjectConfigLoaderService } =
    await import("../../src/domains/projects/services/project-config-loader.service.js");
  await app.get(AccessRulesService).onApplicationBootstrap();
  await app.get(ProjectConfigLoaderService).onApplicationBootstrap();
  const { SearchProfilesService } =
    await import("../../src/domains/discovery/services/search-profiles.service.js");
  await app.get(SearchProfilesService).onApplicationBootstrap();
  const { TargetSourcesService } =
    await import("../../src/domains/discovery/services/target-sources.service.js");
  await app.get(TargetSourcesService).onApplicationBootstrap();
}
