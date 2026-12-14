import { createTwoFilesPatch } from "diff";

/** Unified diff between two YAML versions (null when there is no previous version or no change). */
export function configDiff(slug: string, previous: string | null, next: string): string | null {
  if (previous === null || previous === next) return null;
  return createTwoFilesPatch(
    `${slug}.yaml (previous)`,
    `${slug}.yaml`,
    previous,
    next,
    undefined,
    undefined,
    { context: 3 },
  );
}
