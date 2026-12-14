import cronParser from "cron-parser";
import { ValidationError } from "@core/error";
import { toRegistrableDomain } from "@core/types";

export type SearchProfileSource = "config" | "ui";

export interface SearchProfile {
  id: string;
  projectSlug: string;
  name: string;
  source: SearchProfileSource;
  queries: string[];
  locations: string[];
  /** "metro_list:<name>" or "explicit". */
  locationSource: string;
  segments: string[];
  excludeDomains: string[];
  provider: string | null;
  schedule: string | null;
  maxResultsPerQuery: number;
  freshnessDays: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields an admin (or the YAML file) controls. */
export interface SearchProfileInput {
  name: string;
  queries: string[];
  locations: string[];
  locationSource: string;
  segments: string[];
  excludeDomains: string[];
  provider: string | null;
  schedule: string | null;
  maxResultsPerQuery: number;
  freshnessDays: number;
  active: boolean;
}

export interface ProfileRules {
  /** Search providers named in providers.yaml. */
  providers: string[];
  /** Segments declared by the project. */
  segments: string[];
}

export const PROFILE_LIMITS = { queries: 50, locations: 500, excludeDomains: 200 } as const;

const dedupe = (xs: string[]) => [...new Set(xs)];

/** True for a valid 5-field cron expression (minute hour day month weekday). */
export function isValidCron(expr: string): boolean {
  if (expr.trim().split(/\s+/).length !== 5) return false;
  try {
    cronParser.parseExpression(expr, { utc: true });
    return true;
  } catch {
    return false;
  }
}

/** Trims, de-duplicates and validates profile input. Throws ValidationError listing every problem. */
export function normalizeProfileInput(input: SearchProfileInput, rules: ProfileRules): SearchProfileInput {
  const issues: string[] = [];
  const name = input.name.trim();
  if (!name) issues.push("name: required");
  const queries = dedupe(input.queries.map((q) => q.trim().replace(/\s+/g, " ")).filter(Boolean));
  if (queries.length === 0) issues.push("queries: at least one query is required");
  if (queries.length > PROFILE_LIMITS.queries) issues.push(`queries: at most ${PROFILE_LIMITS.queries}`);
  const locations = dedupe(input.locations.map((l) => l.trim()).filter(Boolean));
  if (locations.length > PROFILE_LIMITS.locations)
    issues.push(`locations: at most ${PROFILE_LIMITS.locations}`);
  const excludeDomains: string[] = [];
  for (const d of dedupe(input.excludeDomains.map((x) => x.trim()).filter(Boolean))) {
    try {
      excludeDomains.push(toRegistrableDomain(d));
    } catch {
      issues.push(`excludeDomains: "${d}" is not a domain`);
    }
  }
  if (excludeDomains.length > PROFILE_LIMITS.excludeDomains)
    issues.push(`excludeDomains: at most ${PROFILE_LIMITS.excludeDomains}`);
  const unknownSegments = input.segments.filter((s) => !rules.segments.includes(s));
  if (unknownSegments.length)
    issues.push(`segments: unknown ${unknownSegments.join(", ")} (project has ${rules.segments.join(", ")})`);
  if (input.provider !== null && !rules.providers.includes(input.provider))
    issues.push(`provider: must be one of ${rules.providers.join(", ")}`);
  const schedule = input.schedule?.trim() || null;
  if (schedule !== null && !isValidCron(schedule))
    issues.push(`schedule: "${schedule}" is not a 5-field cron expression (UTC), e.g. "0 3 * * *"`);
  if (
    !Number.isInteger(input.maxResultsPerQuery) ||
    input.maxResultsPerQuery < 1 ||
    input.maxResultsPerQuery > 100
  )
    issues.push("maxResultsPerQuery: 1-100");
  if (!Number.isInteger(input.freshnessDays) || input.freshnessDays < 0 || input.freshnessDays > 90)
    issues.push("freshnessDays: 0-90");
  if (issues.length) throw new ValidationError("Invalid search profile", { issues });
  return {
    ...input,
    name,
    queries,
    locations,
    excludeDomains: dedupe(excludeDomains),
    segments: dedupe(input.segments),
    schedule,
  };
}

export interface PlannedExecution {
  query: string;
  location: string | null;
}

/** Every (query × location) call a run makes. A profile without locations searches each query once, unlocalized. */
export function planExecutions(p: Pick<SearchProfile, "queries" | "locations">): PlannedExecution[] {
  const locations: (string | null)[] = p.locations.length ? p.locations : [null];
  return p.queries.flatMap((query) => locations.map((location) => ({ query, location })));
}

/** Search API credits for one call: Serper bills 1 credit up to 10 results and 2 credits for 11-100. */
export function estimateCredits(maxResults: number): number {
  return maxResults > 10 ? 2 : 1;
}
