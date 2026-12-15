import { ConflictError, ValidationError } from "@core/error";
import { toRegistrableDomain } from "@core/types";
import type { RobotsDecision } from "@core/fetch";
import type { JobAdapterConfig, ProjectConfig } from "@domains/projects";
import { isValidCron } from "./search-profile.js";
import type { SearchRunStatus, SearchRunTrigger } from "./search-run.js";

export type TargetSourceKind = "employer" | "job_board";
export type SourceTermsStatus = "unreviewed" | "restricted" | "allowed";
export type SourceSupport = "pending" | "supported" | "unsupported";

/** Fields an admin (or the YAML file) controls. */
export interface TargetSourceInput {
  name: string;
  kind: TargetSourceKind;
  url: string;
  companyName: string | null;
  companyDomain: string | null;
  adapter: JobAdapterConfig | null;
  adapterPinned: boolean;
  countries: string[];
  locations: string[];
  /** Replaces the project's title keywords when not empty. */
  keywords: string[];
  schedule: string | null;
  active: boolean;
}

export interface SourceTerms {
  termsStatus: SourceTermsStatus;
  termsUrl: string | null;
  termsNote: string | null;
  /** Set when the status was decided in the app. */
  termsBy: string | null;
  termsAt: Date | null;
}

export interface SurveyResult {
  support: Exclude<SourceSupport, "pending">;
  supportReason: string | null;
  robots: RobotsDecision;
  hasPostedDate: boolean | null;
  adapter: JobAdapterConfig | null;
}

export interface TargetSource extends TargetSourceInput, SourceTerms {
  id: string;
  projectSlug: string;
  origin: "config" | "ui";
  support: SourceSupport;
  supportReason: string | null;
  robots: RobotsDecision;
  hasPostedDate: boolean | null;
  surveyedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DirectedRun {
  id: string;
  sourceId: string;
  sourceName: string;
  projectSlug: string;
  status: SearchRunStatus;
  trigger: SearchRunTrigger;
  requestedBy: string | null;
  pagesFetched: number;
  apiRequests: number;
  /** Postings read; fresh + undated + stale + notRelevant. */
  found: number;
  fresh: number;
  undated: number;
  stale: number;
  notRelevant: number;
  /** Job URLs skipped because nothing changed since they were last read. */
  unchanged: number;
  blockedRobots: number;
  note: string | null;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export type RunCounter =
  | "pagesFetched"
  | "apiRequests"
  | "found"
  | "fresh"
  | "undated"
  | "stale"
  | "notRelevant"
  | "unchanged"
  | "blockedRobots";
export type RunDelta = Partial<Record<RunCounter, number>>;

export const TERMS_REASON = "The site's terms prohibit automated collection. A super admin can clear it.";

/** Why a source can't be read right now, or null when it can. Checked when a run starts and again when it executes. */
export function notRunnableReason(s: TargetSource): string | null {
  if (s.termsStatus === "restricted") return TERMS_REASON;
  if (!s.active) return "The source is inactive; activate it to run.";
  if (s.support === "pending") return "The source has not been checked yet; wait for the check to finish.";
  if (s.support === "unsupported" || !s.adapter)
    return `The source is not supported: ${s.supportReason ?? "no way to read its jobs"}`;
  return null;
}

export function assertRunnable(s: TargetSource): void {
  const reason = notRunnableReason(s);
  if (reason) throw new ConflictError(`"${s.name}" can't run. ${reason}`);
}

const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

/** Trims, de-duplicates and validates. Throws ValidationError listing every problem. */
export function normalizeSourceInput(input: TargetSourceInput): TargetSourceInput {
  const issues: string[] = [];
  const name = input.name.trim();
  if (!name) issues.push("name: required");
  let url = input.url.trim();
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    toRegistrableDomain(u.hostname);
    if (u.username || u.password) issues.push("url: must not contain a user name or password");
    url = u.toString();
  } catch {
    issues.push("url: must be a public web address like https://careers.example.com");
  }
  let companyDomain: string | null = null;
  if (input.companyDomain?.trim())
    try {
      companyDomain = toRegistrableDomain(input.companyDomain);
    } catch {
      issues.push(`companyDomain: "${input.companyDomain}" is not a domain`);
    }
  const countries = clean(input.countries.map((c) => c.toUpperCase()));
  if (countries.length === 0) issues.push("countries: at least one is required");
  if (countries.some((c) => !/^[A-Z]{2}$/.test(c))) issues.push("countries: use two-letter codes like US");
  const locations = clean(input.locations);
  if (locations.length > 200) issues.push("locations: at most 200");
  const keywords = clean(input.keywords);
  if (keywords.length > 50) issues.push("keywords: at most 50");
  const schedule = input.schedule?.trim() || null;
  if (schedule !== null && !isValidCron(schedule))
    issues.push(`schedule: "${schedule}" is not a 5-field cron expression (UTC), e.g. "0 11 * * *"`);
  if (issues.length) throw new ValidationError("Invalid target source", { issues });
  return {
    ...input,
    name,
    url,
    companyName: input.companyName?.trim() || null,
    companyDomain,
    countries,
    locations,
    keywords,
    schedule,
  };
}

/** Title keywords for a source: its own, else the directed-search list, else the project's relevance keywords. */
export function keywordsFor(
  source: Pick<TargetSource, "keywords">,
  config: Pick<ProjectConfig, "directed_searches" | "relevance">,
): string[] {
  if (source.keywords.length) return source.keywords;
  const { title_keywords: titles } = config.directed_searches;
  return titles.length ? titles : config.relevance.keywords_positive;
}
