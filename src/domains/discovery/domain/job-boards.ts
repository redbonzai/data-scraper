import type { JobAdapterConfig } from "@domains/projects";

/** A careers link that points at a job board we can read, or one we recognise but can't read yet. */
export type DetectedJobBoard =
  | { supported: true; adapter: JobAdapterConfig; label: string; key: string }
  | { supported: false; name: string; key: string };

const WORKDAY_HOST = /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/;
const LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;
const BOARD_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Boards recognised by host but not read yet: they have no public listing API we can use politely. */
const UNSUPPORTED: { test: RegExp; name: string }[] = [
  { test: /(^|\.)icims\.com$/, name: "iCIMS" },
  { test: /(^|\.)taleo\.net$/, name: "Taleo" },
  { test: /(^|\.)successfactors\.(com|eu)$/, name: "SuccessFactors" },
  { test: /(^|\.)ultipro\.com$/, name: "UKG" },
  { test: /(^|\.)ukg\.net$/, name: "UKG" },
  { test: /(^|\.)paylocity\.com$/, name: "Paylocity" },
  { test: /(^|\.)adp\.com$/, name: "ADP" },
  { test: /(^|\.)bamboohr\.com$/, name: "BambooHR" },
  { test: /(^|\.)jobvite\.com$/, name: "Jobvite" },
  { test: /(^|\.)paycomonline\.net$/, name: "Paycom" },
  { test: /(^|\.)eu\.greenhouse\.io$/, name: "Greenhouse EU" },
  { test: /(^|\.)eu\.lever\.co$/, name: "Lever EU" },
];

const segments = (u: URL) =>
  u.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));

function supported(adapter: JobAdapterConfig, label: string, key: string): DetectedJobBoard {
  return { supported: true, adapter, label, key };
}

/**
 * The job board a link points at (Decision 0018): Greenhouse, Lever, SmartRecruiters, Ashby and Workday are read
 * through their public listing APIs; other applicant-tracking hosts are named so the admin can see why no jobs came.
 */
export function detectJobBoard(raw: string): DetectedJobBoard | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const path = segments(u);
  for (const x of UNSUPPORTED)
    if (x.test.test(host)) return { supported: false, name: x.name, key: `${x.name}:${host}` };

  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    const board = path[0] === "embed" ? u.searchParams.get("for") : path[0];
    return board && BOARD_ID.test(board)
      ? supported({ type: "greenhouse", board }, `Greenhouse: ${board}`, `greenhouse:${board.toLowerCase()}`)
      : null;
  }
  if (host === "jobs.lever.co") {
    const board = path[0];
    return board && BOARD_ID.test(board)
      ? supported({ type: "lever", board }, `Lever: ${board}`, `lever:${board.toLowerCase()}`)
      : null;
  }
  if (host === "careers.smartrecruiters.com" || host === "jobs.smartrecruiters.com") {
    const board = path[0];
    return board && BOARD_ID.test(board)
      ? supported(
          { type: "smartrecruiters", board },
          `SmartRecruiters: ${board}`,
          `smartrecruiters:${board.toLowerCase()}`,
        )
      : null;
  }
  if (host === "jobs.ashbyhq.com") {
    const board = path[0];
    return board && BOARD_ID.test(board)
      ? supported({ type: "ashby", board }, `Ashby: ${board}`, `ashby:${board.toLowerCase()}`)
      : null;
  }
  const wd = WORKDAY_HOST.exec(host);
  if (wd) {
    const site = path.find((s) => !LOCALE.test(s));
    if (!site || !BOARD_ID.test(site) || site === "wday")
      return { supported: false, name: "Workday", key: `workday:${host}` };
    return supported(
      { type: "workday", host, tenant: wd[1], site },
      `Workday: ${wd[1]}/${site}`,
      `workday:${host}/${site.toLowerCase()}`,
    );
  }
  return null;
}
