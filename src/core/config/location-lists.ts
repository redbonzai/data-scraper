import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ConfigError } from "../error/app-error.js";
import { loadYamlFile } from "./yaml-loader.js";

/** Schema for config/locations/<name>.yaml: a named list of search locations (Serper/Google format). */
export const locationListSchema = z
  .object({
    version: z.literal(1),
    name: z.string().regex(/^[a-z0-9_]+$/, "must be lowercase letters, digits or underscores"),
    country: z.string().regex(/^[A-Z]{2}$/),
    locations: z
      .array(z.string().min(2).max(120))
      .min(1)
      .refine((l) => new Set(l).size === l.length, { message: "locations must be unique" }),
  })
  .strict();

export type LocationList = z.infer<typeof locationListSchema>;

/** Loads every list in <configDir>/locations. The file name (without .yaml) must equal the list name. */
export async function loadLocationLists(configDir: string): Promise<Map<string, LocationList>> {
  const dir = join(configDir, "locations");
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml")).sort();
  } catch {
    return new Map();
  }
  const lists = new Map<string, LocationList>();
  for (const file of files) {
    const { value } = await loadYamlFile(join(dir, file), locationListSchema);
    const stem = file.replace(/\.ya?ml$/, "");
    if (value.name !== stem)
      throw new ConfigError(`${join(dir, file)}: name "${value.name}" must match the file name "${stem}"`, [
        `name: expected "${stem}"`,
      ]);
    lists.set(value.name, value);
  }
  return lists;
}
