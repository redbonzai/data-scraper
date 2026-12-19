import { getDomain } from "tldts";
import type { JobAdapterConfig } from "@domains/projects";

/**
 * A careers link to a job board on another site (Decision 0018). Any board is read: through its published listing
 * API when it has one (`feed`), otherwise through its pages with the robots-aware fetcher (`feed: null`).
 */
export interface DetectedJobBoard {
  /** What the admin sees: "Greenhouse: acme", "iCIMS (careers-acme.icims.com)", "jobs.acme-careers.com". */
  label: string;
  /** Same board, same key: links to it are read once. */
  key: string;
  url: string;
  feed: JobAdapterConfig | null;
}

const WORKDAY_HOST = /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/;
const LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;
const BOARD_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Hosts named for the admin. They have no listing API we use; their pages are read like any other board's. */
const NAMED: { test: RegExp; name: string }[] = [
  { test: /(^|\.)icims\.com$/, name: "iCIMS" },
  { test: /(^|\.)taleo\.net$/, name: "Taleo" },
  { test: /(^|\.)successfactors\.(com|eu)$/, name: "SuccessFactors" },
  { test: /(^|\.)(ultipro\.com|ukg\.net)$/, name: "UKG" },
  { test: /(^|\.)paylocity\.com$/, name: "Paylocity" },
  { test: /(^|\.)adp\.com$/, name: "ADP" },
  { test: /(^|\.)bamboohr\.com$/, name: "BambooHR" },
  { test: /(^|\.)jobvite\.com$/, name: "Jobvite" },
  { test: /(^|\.)paycomonline\.net$/, name: "Paycom" },
  { test: /(^|\.)myworkdayjobs\.com$/, name: "Workday" },
  { test: /(^|\.)eu\.greenhouse\.io$/, name: "Greenhouse EU" },
  { test: /(^|\.)eu\.lever\.co$/, name: "Lever EU" },
];

/**
 * Sites never read for jobs, whatever links to them: LinkedIn (owner decision: no automated LinkedIn reading) and
 * social networks, which hold no job listings of their own.
 */
const NEVER =
  /(^|\.)(linkedin\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|threads\.net)$/;

/** Link text or path that says "jobs here". */
const CAREERS =
  /\b(careers?|jobs?|employment|join[-_ ]?(us|our[-_ ]?team)|work[-_ ]?(with|for)[-_ ]?us|hiring|openings?|opportunities|vacanc(y|ies)|apply)\b/i;

const segments = (u: URL) =>
  u.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));

function feedBoard(
  u: URL,
  host: string,
  path: string[],
): { feed: JobAdapterConfig; label: string; key: string } | null {
  const id = (raw: string | null | undefined) => (raw && BOARD_ID.test(raw) ? raw : null);
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    const board = id(path[0] === "embed" ? u.searchParams.get("for") : path[0]);
    return board
      ? {
          feed: { type: "greenhouse", board },
          label: `Greenhouse: ${board}`,
          key: `greenhouse:${board.toLowerCase()}`,
        }
      : null;
  }
  if (host === "jobs.lever.co") {
    const board = id(path[0]);
    return board
      ? { feed: { type: "lever", board }, label: `Lever: ${board}`, key: `lever:${board.toLowerCase()}` }
      : null;
  }
  if (host === "careers.smartrecruiters.com" || host === "jobs.smartrecruiters.com") {
    const board = id(path[0]);
    return board
      ? {
          feed: { type: "smartrecruiters", board },
          label: `SmartRecruiters: ${board}`,
          key: `smartrecruiters:${board.toLowerCase()}`,
        }
      : null;
  }
  if (host === "jobs.ashbyhq.com") {
    const board = id(path[0]);
    return board
      ? { feed: { type: "ashby", board }, label: `Ashby: ${board}`, key: `ashby:${board.toLowerCase()}` }
      : null;
  }
  const wd = WORKDAY_HOST.exec(host);
  if (wd) {
    const site = id(path.find((s) => !LOCALE.test(s)));
    if (site && site !== "wday")
      return {
        feed: { type: "workday", host, tenant: wd[1], site },
        label: `Workday: ${wd[1]}/${site}`,
        key: `workday:${host}/${site.toLowerCase()}`,
      };
  }
  return null;
}

/** True for a site no job is ever read from (LinkedIn, social networks). */
export function neverReadForJobs(raw: string): boolean {
  try {
    return NEVER.test(new URL(raw).hostname.toLowerCase());
  } catch {
    return true;
  }
}

/**
 * The job board a link points at, or null when it isn't one. A link counts when its host is a known board, or when
 * its text or path says it leads to jobs (any other site). Links on `ownDomain` are the company's own pages, not a
 * board; LinkedIn and social networks are never boards.
 */
export function detectJobBoard(
  raw: string,
  text = "",
  ownDomain: string | null = null,
): DetectedJobBoard | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (NEVER.test(host)) return null;
  if (ownDomain && getDomain(host) === ownDomain) return null;
  const path = segments(u);
  const feed = feedBoard(u, host, path);
  if (feed) return { ...feed, url: u.toString() };
  const named = NAMED.find((x) => x.test.test(host));
  if (named) return { label: `${named.name} (${host})`, key: `site:${host}`, url: u.toString(), feed: null };
  if (CAREERS.test(text) || CAREERS.test(host) || path.some((s) => CAREERS.test(s)))
    return { label: host, key: `site:${host}`, url: u.toString(), feed: null };
  return null;
}
