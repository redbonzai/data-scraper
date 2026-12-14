import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import type { z } from "zod";
import { ConfigError } from "../error/app-error.js";

export interface LoadedYaml<T> {
  readonly value: T;
  readonly text: string;
  readonly hash: string;
}

/** Parses YAML text and validates it against a Zod schema. Throws ConfigError listing every issue. */
export function parseYaml<S extends z.ZodType>(
  text: string,
  schema: S,
  source: string,
): LoadedYaml<z.infer<S>> {
  let raw: unknown;
  try {
    raw = parse(text, { prettyErrors: true });
  } catch (err) {
    throw new ConfigError(`${source}: invalid YAML`, [err instanceof Error ? err.message : String(err)]);
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map(
      (i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`,
    );
    throw new ConfigError(
      `${source}: ${issues.length} validation issue(s):\n  - ${issues.join("\n  - ")}`,
      issues,
    );
  }
  return { value: result.data, text, hash: createHash("sha256").update(text).digest("hex") };
}

export async function loadYamlFile<S extends z.ZodType>(
  path: string,
  schema: S,
): Promise<LoadedYaml<z.infer<S>>> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    throw new ConfigError(`${path}: cannot read file`, [err instanceof Error ? err.message : String(err)]);
  }
  return parseYaml(text, schema, path);
}
