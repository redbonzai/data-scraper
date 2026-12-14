import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseYaml } from "@core/config/yaml-loader";
import { providersConfigSchema, type ProvidersConfig } from "@core/config/providers.schema";
import { ProvidersConfigService } from "@core/config/providers-config.service";

export const PROVIDERS_YAML_PATH = resolve(__dirname, "../../config/providers.yaml");

/** The real config/providers.yaml, optionally patched, wrapped in the service. */
export function makeProvidersConfig(patch?: (c: ProvidersConfig) => void): ProvidersConfigService {
  const loaded = parseYaml(
    readFileSync(PROVIDERS_YAML_PATH, "utf8"),
    providersConfigSchema,
    "providers.yaml",
  );
  const value = structuredClone(loaded.value);
  patch?.(value);
  return new ProvidersConfigService({ ...loaded, value });
}
