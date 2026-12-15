import { z } from "zod";
import { countryCode, htmlToText, normalizeCompany, parsePlace, stateCode } from "../domain/posting.js";
import { freshnessOf, postedDay } from "../domain/posting-dates.js";
import {
  JobSourceError,
  type JobSourceAdapter,
  type JobSourceContext,
  type JobSourceItem,
} from "./job-source.port.js";
import type { HttpFetch } from "./search-provider.port.js";

const TIMEOUT_MS = 30_000;

/** Calls a published API. `label` is used in messages instead of the URL, which may hold a key (Jooble). */
async function callApi<T>(
  label: string,
  fetchFn: HttpFetch,
  url: string,
  init: RequestInit,
  schema: z.ZodType<T>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new JobSourceError(`${label} could not be reached`, true);
  }
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status === 401 || res.status === 403) throw new JobSourceError(`${label} rejected the API key`);
    if (res.status === 404) throw new JobSourceError(`${label}: no such job board`);
    if (res.status === 429) throw new JobSourceError(`${label}: request limit reached`);
    throw new JobSourceError(`${label} answered HTTP ${res.status}`, res.status >= 500);
  }
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new JobSourceError(`${label} answered in an unexpected format`);
  return parsed.data;
}

const str = z.string().nullish();

const joobleBody = z.object({
  totalCount: z.number(),
  jobs: z.array(
    z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      title: z.string(),
      link: z.string(),
      location: str,
      snippet: str,
      company: str,
      type: str,
      updated: str,
    }),
  ),
});

/**
 * Jooble's job search API (US listings with a jooble.org key). It has no posted date, only "updated", so its
 * postings are kept as undated. Each page of results is one request against the daily limit.
 */
export class JoobleAdapter implements JobSourceAdapter {
  readonly type = "jooble" as const;

  constructor(
    private readonly cfg: { company_names: string[] },
    private readonly apiKey: string,
    private readonly fetchFn: HttpFetch,
  ) {}

  async *postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem> {
    const wanted = new Set(this.cfg.company_names.map(normalizeCompany));
    const byCompany = wanted.size > 0;
    const queries = byCompany ? this.cfg.company_names : ctx.keywords;
    const seen = new Set<string>();
    let requests = 0;
    // Page 1 of every query first, then page 2, so a small daily limit still covers every query.
    const open = queries.map((q) => ({ q, received: 0 }));
    for (let page = 1; open.length > 0; page++) {
      for (const query of [...open]) {
        if (requests >= ctx.maxRequests) {
          yield { kind: "more_left", remaining: null };
          return;
        }
        requests++;
        yield { kind: "request", metered: true };
        const body = await callApi(
          "Jooble",
          this.fetchFn,
          `https://jooble.org/api/${this.apiKey}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              keywords: query.q,
              location: "",
              page: String(page),
              ...(byCompany ? { companysearch: "true" } : {}),
            }),
          },
          joobleBody,
        );
        query.received += body.jobs.length;
        if (body.jobs.length === 0 || query.received >= body.totalCount) open.splice(open.indexOf(query), 1);
        for (const j of body.jobs) {
          if (seen.has(j.id)) continue;
          seen.add(j.id);
          if (byCompany && !wanted.has(normalizeCompany(j.company ?? ""))) continue;
          // Updated before the window means posted before it too.
          if (freshnessOf(postedDay(j.updated, ctx.timeZone), ctx.window) === "stale") continue;
          const version = j.updated ?? "";
          if (await ctx.isKnown(j.link, version)) {
            yield { kind: "unchanged" };
            continue;
          }
          const place = parsePlace(j.location ?? null);
          yield {
            kind: "posting",
            url: j.link,
            version,
            posting: {
              externalId: j.id,
              url: j.link,
              title: htmlToText(j.title),
              companyName: j.company?.trim() || null,
              ...place,
              country: place.country ?? "US",
              posted: null,
              updated: j.updated ?? null,
              employmentType: j.type?.trim() || null,
              text: htmlToText(j.snippet ?? ""),
            },
          };
        }
      }
    }
  }
}

const greenhouseBody = z.object({
  jobs: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      absolute_url: z.string(),
      location: z.object({ name: str }).nullish(),
      first_published: str,
      updated_at: str,
      company_name: str,
      content: str,
    }),
  ),
});

const leverBody = z.array(
  z.object({
    id: z.string(),
    text: z.string(),
    hostedUrl: z.string(),
    createdAt: z.number().nullish(),
    country: str,
    categories: z.object({ location: str, commitment: str }).nullish(),
    descriptionPlain: str,
    additionalPlain: str,
  }),
);

const smartRecruitersBody = z.object({
  totalFound: z.number(),
  content: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      releasedDate: str,
      company: z.object({ identifier: z.string(), name: str }),
      location: z.object({ city: str, region: str, country: str }).nullish(),
      typeOfEmployment: z.object({ label: str }).nullish(),
    }),
  ),
});

type Feed = { type: "greenhouse" | "lever" | "smartrecruiters"; board: string };
type FeedJob = JobSourceItem & { kind: "posting" };
const SMARTRECRUITERS_PAGE = 100;

/** Public job-board APIs that applicant-tracking systems publish for an employer's openings. No key needed. */
export class AtsFeedAdapter implements JobSourceAdapter {
  readonly type: Feed["type"];

  constructor(
    private readonly cfg: Feed,
    private readonly fetchFn: HttpFetch,
  ) {
    this.type = cfg.type;
  }

  async *postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem> {
    for (let page = 0; ; page++) {
      if (page >= ctx.maxRequests) {
        yield { kind: "more_left", remaining: null };
        return;
      }
      yield { kind: "request", metered: false };
      const { jobs, last } = await this.load(page);
      for (const j of jobs) yield (await ctx.isKnown(j.url, j.version)) ? { kind: "unchanged" } : j;
      if (last) return;
    }
  }

  private async load(page: number): Promise<{ jobs: FeedJob[]; last: boolean }> {
    const board = encodeURIComponent(this.cfg.board);
    const get = <T>(label: string, url: string, schema: z.ZodType<T>) =>
      callApi(label, this.fetchFn, url, { method: "GET" }, schema);
    const item = (posting: FeedJob["posting"]): FeedJob => ({
      kind: "posting",
      url: posting.url,
      version: String(posting.posted ?? ""),
      posting,
    });
    if (this.cfg.type === "greenhouse") {
      const b = await get(
        "Greenhouse",
        `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`,
        greenhouseBody,
      );
      return {
        last: true,
        jobs: b.jobs.map((j) =>
          item({
            externalId: String(j.id),
            url: j.absolute_url,
            title: j.title.trim(),
            companyName: j.company_name ?? null,
            ...parsePlace(j.location?.name ?? null),
            posted: j.first_published ?? null,
            updated: j.updated_at ?? null,
            employmentType: null,
            text: htmlToText(j.content ?? ""),
          }),
        ),
      };
    }
    if (this.cfg.type === "lever") {
      const b = await get("Lever", `https://api.lever.co/v0/postings/${board}?mode=json`, leverBody);
      return {
        last: true,
        jobs: b.map((j) => {
          const place = parsePlace(j.categories?.location ?? null);
          return item({
            externalId: j.id,
            url: j.hostedUrl,
            title: j.text.trim(),
            companyName: null,
            ...place,
            country: countryCode(j.country) ?? place.country,
            posted: j.createdAt ?? null,
            updated: null,
            employmentType: j.categories?.commitment ?? null,
            text: [j.descriptionPlain, j.additionalPlain]
              .filter(Boolean)
              .join(" ")
              .replace(/\s+/g, " ")
              .trim(),
          });
        }),
      };
    }
    const offset = page * SMARTRECRUITERS_PAGE;
    const b = await get(
      "SmartRecruiters",
      `https://api.smartrecruiters.com/v1/companies/${board}/postings?limit=${SMARTRECRUITERS_PAGE}&offset=${offset}`,
      smartRecruitersBody,
    );
    return {
      last: b.content.length === 0 || offset + b.content.length >= b.totalFound,
      jobs: b.content.map((j) => {
        const country = countryCode(j.location?.country);
        const region = j.location?.region ?? null;
        return item({
          externalId: j.id,
          url: `https://jobs.smartrecruiters.com/${encodeURIComponent(j.company.identifier)}/${j.id}`,
          title: j.name.trim(),
          companyName: j.company.name ?? null,
          city: j.location?.city ?? null,
          state: country === "US" ? stateCode(region) : region,
          country,
          posted: j.releasedDate ?? null,
          updated: null,
          employmentType: j.typeOfEmployment?.label ?? null,
          text: "",
        });
      }),
    };
  }
}
