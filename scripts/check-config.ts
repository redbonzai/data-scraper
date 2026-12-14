/**
 * Validates config/providers.yaml and every config/projects/*.yaml without starting the app.
 * Usage: npm run config:check [-- --dir ./config]
 */
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
// Direct imports, not the @core/config barrel: the barrel loads the Nest config module, which validates the
// whole environment (DATABASE_URL, …) on import. This check reads YAML only and must run without any secrets.
import { loadLocationLists } from "@core/config/location-lists";
import { providersConfigSchema } from "@core/config/providers.schema";
import { loadYamlFile } from "@core/config/yaml-loader";
import { ConfigError } from "@core/error/app-error";
import { projectConfigSchema } from "@domains/projects/domain/project-config.schema";

async function main(): Promise<void> {
  const dirArg = process.argv.indexOf("--dir");
  const dir = resolve(dirArg > -1 ? (process.argv[dirArg + 1] ?? "./config") : "./config");
  const failures: string[] = [];
  const check = async (path: string, run: () => Promise<unknown>) => {
    try {
      await run();
      console.log(`ok    ${path}`);
    } catch (err) {
      failures.push(path);
      console.error(`FAIL  ${path}\n${err instanceof ConfigError ? err.message : String(err)}`);
    }
  };
  await check(join(dir, "providers.yaml"), () =>
    loadYamlFile(join(dir, "providers.yaml"), providersConfigSchema),
  );
  let lists = new Map<string, unknown>();
  await check(join(dir, "locations"), async () => {
    lists = await loadLocationLists(dir);
  });
  const projectsDir = join(dir, "projects");
  for (const file of (await readdir(projectsDir))
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()) {
    await check(join(projectsDir, file), async () => {
      const { value } = await loadYamlFile(join(projectsDir, file), projectConfigSchema);
      const missing = value.search_profiles
        .map((p) => (p.locations.source === "metro_list" ? p.locations.list : null))
        .filter((l): l is string => l !== null && !lists.has(l));
      if (missing.length) throw new ConfigError(`unknown location list(s): ${missing.join(", ")}`, missing);
    });
  }
  if (failures.length) process.exit(1);
}

void main();
