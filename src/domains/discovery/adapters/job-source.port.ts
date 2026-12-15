import type { FetchOutcome } from "@core/fetch";
import type { JobAdapterConfig } from "@domains/projects";
import type { RawPosting } from "../domain/posting.js";
import type { FreshWindow } from "../domain/posting-dates.js";

/** The robots-aware fetcher. Adapters that read a website get nothing else to fetch with (Decision 0005). */
export interface PageFetcher {
  get(url: string): Promise<FetchOutcome>;
}

export interface JobSourceContext {
  /** Title keywords: what feeds are asked for, and which job URLs are worth opening. */
  keywords: string[];
  window: FreshWindow;
  timeZone: string;
  /** Requests this call may still make (site pages or API requests). */
  maxRequests: number;
  /** True when this version of the URL was already read with the same filters. */
  isKnown(url: string, version: string): Promise<boolean>;
}

/** What an adapter reports as it works, so every step can be saved and counted as it happens. */
export type JobSourceItem =
  | { kind: "request"; metered: boolean }
  | { kind: "posting"; url: string; version: string; posting: RawPosting }
  | { kind: "unchanged" }
  /** Read, but not a job posting (removed, or no structured data). */
  | { kind: "not_a_posting"; url: string; version: string; reason: string }
  | { kind: "blocked_robots"; url: string }
  | { kind: "failed"; url: string; reason: string }
  /** The request limit was reached with more left to read. */
  | { kind: "more_left"; remaining: number | null };

export interface JobSourceAdapter {
  readonly type: JobAdapterConfig["type"] | "fake";
  postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem>;
}

/** The source can't be read at all right now (bad key, feed gone, robots.txt, rate limit). Ends the run. */
export class JobSourceError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "JobSourceError";
  }
}

/** Reads a page or throws a JobSourceError saying why the whole source can't be read. */
export async function getOrThrow(fetcher: PageFetcher, url: string): Promise<string> {
  const r = await fetcher.get(url);
  if (r.kind === "ok") return r.body;
  throw new JobSourceError(`${url}: ${describeFailure(r)}`, isTransient(r));
}

export function describeFailure(r: Exclude<FetchOutcome, { kind: "ok" }>): string {
  switch (r.kind) {
    case "blocked_robots":
      return "robots.txt does not allow it";
    case "blocked_unsafe":
      return `refused (${r.reason})`;
    case "http_error":
      return `the site answered HTTP ${r.status}`;
    case "too_large":
      return `response too large (${r.bytes} bytes)`;
    case "network_error":
      return `could not be reached (${r.message})`;
  }
}

export const isTransient = (r: FetchOutcome): boolean =>
  r.kind === "network_error" || (r.kind === "http_error" && (r.status === 429 || r.status >= 500));
