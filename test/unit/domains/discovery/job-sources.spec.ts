import type { ConfigService } from "@nestjs/config";
import { PoliteFetchService, type FetchOutcome, type FetchTransport } from "@core/fetch";
import { HostScheduler } from "@core/fetch/host-scheduler";
import { FakeJobSourceAdapter } from "@domains/discovery/adapters/fake-job-source.adapter";
import { JibeAdapter } from "@domains/discovery/adapters/jibe.adapter";
import { AtsFeedAdapter, JoobleAdapter } from "@domains/discovery/adapters/job-api.adapters";
import { JobPagesAdapter } from "@domains/discovery/adapters/job-pages.adapter";
import {
  describeFailure,
  type JobSourceAdapter,
  type JobSourceContext,
  type JobSourceItem,
} from "@domains/discovery/adapters/job-source.port";
import { JobSourceRegistry } from "@domains/discovery/adapters/job-source.registry";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const ctx = (o: Partial<JobSourceContext> = {}): JobSourceContext => ({
  keywords: ["warehouse", "forklift", "order picker"],
  window: { from: "2026-12-09", to: "2026-12-15" },
  timeZone: "America/Chicago",
  maxRequests: 50,
  isKnown: () => Promise.resolve(false),
  ...o,
});
const drain = async (a: JobSourceAdapter, c = ctx()): Promise<JobSourceItem[]> => {
  const out: JobSourceItem[] = [];
  for await (const i of a.postings(c)) out.push(i);
  return out;
};
const postings = (items: JobSourceItem[]) => items.flatMap((i) => (i.kind === "posting" ? [i.posting] : []));
const count = (items: JobSourceItem[], kind: JobSourceItem["kind"]) =>
  items.filter((i) => i.kind === kind).length;

const ok = (url: string, body: string): FetchOutcome => ({
  kind: "ok",
  url,
  finalUrl: url,
  status: 200,
  contentType: null,
  body,
  bytes: body.length,
});
/** A website: URL → body or failure; records what was asked for. */
const site = (pages: Record<string, string | Exclude<FetchOutcome, { kind: "ok" }>>) => {
  const asked: string[] = [];
  return {
    asked,
    get: (url: string): Promise<FetchOutcome> => {
      asked.push(url);
      const p = pages[url];
      if (p === undefined) return Promise.resolve({ kind: "http_error", url, status: 404 });
      return Promise.resolve(typeof p === "string" ? ok(url, p) : p);
    },
  };
};
const jobPage = (title: string, date = "2026-12-14") =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title, datePosted: date, identifier: title })}</script>`;
const sitemap = (...urls: [string, string?][]) =>
  `<urlset>${urls.map(([u, m]) => `<url><loc>${u}</loc>${m ? `<lastmod>${m}</lastmod>` : ""}</url>`).join("")}</urlset>`;

describe("JibeAdapter (H-E-B)", () => {
  const base = "https://careers.heb.test";
  const list = (page: number) => `${base}/api/jobs?page=${page}&sortBy=posted_date&descending=true`;
  const job = (id: string, posted: string, o = {}) => ({
    data: {
      slug: id,
      title: `Warehouse ${id}`,
      posted_date: posted,
      state: "Texas",
      city: "Temple",
      country_code: "US",
      ...o,
    },
  });
  const body = (...jobs: object[]) => JSON.stringify({ jobs });

  it("reads newest first and stops at the first page that reaches older postings", async () => {
    const web = site({
      [list(1)]: body(
        job("1", "2026-12-15T17:27:00+0000"),
        job("2", "2026-12-14T10:00:00+0000"),
        { data: { slug: "x" } },
        {},
      ),
      [list(2)]: body(
        job("2", "2026-12-14T10:00:00+0000"),
        job("3", "2026-12-08T10:00:00+0000"),
        job("4", "2026-12-09T18:00:00+0000", {
          country_code: undefined,
          country: "Canada",
          state: "Ontario",
        }),
      ),
    });
    const items = await drain(new JibeAdapter({ base_url: base }, web));
    expect(postings(items).map((p) => [p.externalId, p.url, p.state, p.country])).toEqual([
      ["1", `${base}/jobs/1`, "TX", "US"],
      ["2", `${base}/jobs/2`, "TX", "US"],
      ["4", `${base}/jobs/4`, "Ontario", "CA"],
    ]);
    expect(web.asked).toHaveLength(2);
  });
  it("stops at the request limit, on an empty page, and skips what it already read", async () => {
    const web = site({ [list(1)]: body(job("1", "2026-12-15T10:00:00+0000")), [list(2)]: body() });
    expect((await drain(new JibeAdapter({ base_url: base }, web), ctx({ maxRequests: 1 }))).at(-1)).toEqual({
      kind: "more_left",
      remaining: null,
    });
    const again = await drain(
      new JibeAdapter({ base_url: base }, web),
      ctx({ isKnown: () => Promise.resolve(true) }),
    );
    expect([count(again, "unchanged"), count(again, "posting")]).toEqual([1, 0]);
  });
  it("explains a list it can't read", async () => {
    await expect(drain(new JibeAdapter({ base_url: base }, site({ [list(1)]: "<html>" })))).rejects.toThrow(
      "not in the expected format",
    );
    await expect(drain(new JibeAdapter({ base_url: base }, site({ [list(1)]: "{}" })))).rejects.toThrow(
      "not in the expected format",
    );
    await expect(drain(new JibeAdapter({ base_url: base }, site({})))).rejects.toThrow("HTTP 404");
  });
});

describe("JobPagesAdapter (Target, FedEx, DHL, UPS, Trabajo.org)", () => {
  const b = "https://careers.ups.test";
  const cfg = { sitemaps: [`${b}/index.xml`], list_pages: [], url_contains: "/job/" };

  it("follows the sitemap index and opens only recent jobs whose URL names a keyword", async () => {
    const web = site({
      [`${b}/index.xml`]: `<sitemapindex><sitemap><loc>${b}/1.xml</loc></sitemap><sitemap><loc>https://evil.test/2.xml</loc></sitemap></sitemapindex>`,
      [`${b}/1.xml`]: sitemap(
        [`${b}/job/1/Warehouse-Worker-Night`, "2026-12-14"],
        [`${b}/job/2/Warehouse-Worker-Old`, "2026-12-01"],
        [`${b}/job/3/Staff-Nurse-Clinic`, "2026-12-15"],
        [`${b}/job/4/Order-Picker-Day`, "2026-12-15"],
        [`${b}/about/warehouse-life`, "2026-12-15"],
        ["https://other.test/job/9/Warehouse-Worker-Else", "2026-12-15"],
        ["::::", "2026-12-15"],
      ),
      [`${b}/job/1/Warehouse-Worker-Night`]: jobPage("Warehouse Worker"),
      [`${b}/job/4/Order-Picker-Day`]: "<html>gone</html>",
    });
    const items = await drain(new JobPagesAdapter(cfg, web));
    expect(web.asked).toEqual([
      `${b}/index.xml`,
      `${b}/1.xml`,
      `${b}/job/4/Order-Picker-Day`,
      `${b}/job/1/Warehouse-Worker-Night`,
    ]);
    expect(postings(items).map((p) => p.title)).toEqual(["Warehouse Worker"]);
    expect(count(items, "not_a_posting")).toBe(1);
  });

  it("reads list pages, and opens every job when URLs don't carry titles", async () => {
    const t = "https://us.trabajo.test";
    const web = site({
      [`${t}/jobs-warehouse`]: `<a href="/job-5381-1a7e">x</a><a href="${t}/job-5381-1a7e">x</a><a href="/job-99-ab">y</a><a href="/salaries">z</a>`,
      [`${t}/job-5381-1a7e`]: jobPage("A"),
      [`${t}/job-99-ab`]: jobPage("B"),
    });
    const adapter = new JobPagesAdapter(
      { sitemaps: [], list_pages: [`${t}/jobs-warehouse`], url_contains: "/job-" },
      web,
    );
    expect(postings(await drain(adapter)).map((p) => p.title)).toEqual(["A", "B"]);
    expect(await drain(adapter, ctx({ maxRequests: 0 }))).toEqual([]);
  });

  it("says how much is left at the limit and skips unchanged pages without a request", async () => {
    const web = site({
      [`${b}/index.xml`]: sitemap([`${b}/job/1`, "2026-12-15"], [`${b}/job/2`, "2026-12-14"], [`${b}/job/3`]),
      [`${b}/job/2`]: jobPage("W"),
    });
    const items = await drain(
      new JobPagesAdapter(cfg, web),
      ctx({ maxRequests: 2, isKnown: (u) => Promise.resolve(u.endsWith("/1")) }),
    );
    expect(items.map((i) => i.kind)).toEqual(["request", "unchanged", "request", "posting", "more_left"]);
    expect(items.at(-1)).toEqual({ kind: "more_left", remaining: 1 });
  });

  it("reports pages robots.txt blocks, tries on after one failure, and stops when the site struggles", async () => {
    const urls = [1, 2, 3, 4, 5].map((n) => `${b}/job/${n}`);
    const map = sitemap(...urls.map((u): [string] => [u]));
    const down = (u: string): FetchOutcome & { kind: "http_error" } => ({
      kind: "http_error",
      url: u,
      status: 503,
    });
    const items = await drain(
      new JobPagesAdapter(
        cfg,
        site({
          [`${b}/index.xml`]: map,
          [urls[0]]: { kind: "blocked_robots", url: urls[0] },
          [urls[1]]: down(urls[1]),
          [urls[2]]: jobPage("W"),
          [urls[3]]: jobPage("X"),
        }),
      ),
    );
    expect(items.filter((i) => i.kind !== "request").map((i) => i.kind)).toEqual([
      "blocked_robots",
      "failed",
      "posting",
      "posting",
      "not_a_posting",
    ]);
    const struggling = site({
      [`${b}/index.xml`]: map,
      ...Object.fromEntries(urls.map((u) => [u, down(u)])),
    });
    await expect(drain(new JobPagesAdapter(cfg, struggling))).rejects.toThrow(
      "Stopped after 3 failures in a row",
    );
    expect(struggling.asked).toHaveLength(4);
    const slow = site({
      [`${b}/index.xml`]: map,
      [urls[0]]: { kind: "http_error", url: urls[0], status: 429 },
    });
    await expect(drain(new JobPagesAdapter(cfg, slow))).rejects.toThrow("slow down");
    expect(slow.asked).toHaveLength(2);
  });

  it("never requests a URL robots.txt disallows (real fetcher, fake network)", async () => {
    const requested: string[] = [];
    const transport: FetchTransport = {
      now: () => 0,
      lookup: () => Promise.resolve([{ address: "93.184.216.34" }]),
      fetch: (url) => {
        requested.push(url);
        const bodies: Record<string, string> = {
          [`${b}/robots.txt`]:
            "User-agent: *\nDisallow: /job/private\nSitemap: https://careers.ups.test/index.xml",
          [`${b}/index.xml`]: sitemap([`${b}/job/private/1`], [`${b}/job/2`]),
          [`${b}/job/2`]: jobPage("W"),
        };
        return Promise.resolve(new Response(bodies[url] ?? "", { status: bodies[url] ? 200 : 404 }));
      },
    };
    const polite = new PoliteFetchService(
      makeProvidersConfig(),
      transport,
      new HostScheduler(
        1,
        () => 0,
        () => Promise.resolve(),
      ),
    );
    const items = await drain(new JobPagesAdapter(cfg, polite));
    expect([count(items, "blocked_robots"), count(items, "posting")]).toEqual([1, 1]);
    expect(requested.filter((u) => u.includes("private"))).toEqual([]);
    expect(await polite.sitemaps(b)).toEqual([`${b}/index.xml`]);
    expect(await polite.sitemaps("nope")).toEqual([]);
    expect(await polite.sitemaps("https://none.test")).toEqual([]);
  });

  it("names every kind of failure", () => {
    const u = "https://x.test";
    expect([
      describeFailure({ kind: "blocked_robots", url: u }),
      describeFailure({ kind: "blocked_unsafe", url: u, reason: "local" }),
      describeFailure({ kind: "http_error", url: u, status: 500 }),
      describeFailure({ kind: "too_large", url: u, bytes: 9 }),
      describeFailure({ kind: "network_error", url: u, message: "reset" }),
    ]).toEqual([
      "robots.txt does not allow it",
      "refused (local)",
      "the site answered HTTP 500",
      "response too large (9 bytes)",
      "could not be reached (reset)",
    ]);
  });
});

describe("job APIs", () => {
  const api = (...answers: (object | number | Error)[]) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fn = (url: string, init: RequestInit) => {
      calls.push({
        url,
        body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
      });
      const a = answers[Math.min(calls.length, answers.length) - 1];
      if (a instanceof Error) return Promise.reject(a);
      return Promise.resolve(
        typeof a === "number"
          ? new Response("SECRET in body", { status: a })
          : new Response(JSON.stringify(a)),
      );
    };
    return { calls, fn };
  };
  const j = (id: string, o = {}) => ({
    id,
    title: "Warehouse Worker",
    link: `https://jooble.org/jdp/${id}`,
    location: "Findlay, OH",
    snippet: "&nbsp;...pay",
    company: "Target",
    type: "",
    updated: "2026-12-14T00:00:00.0000000",
    ...o,
  });

  it("Jooble: filters by exact company, skips old updates and never claims a posted date", async () => {
    const { calls, fn } = api({
      totalCount: 4,
      jobs: [
        j("1"),
        j("2", { company: "Target Hospitality" }),
        j("3", { updated: "2026-11-25T00:00:00" }),
        j("4", { company: "TARGET CORP", location: "United States", type: "Full-time" }),
      ],
    });
    const items = await drain(
      new JoobleAdapter({ company_names: ["Target", "Target Corporation"] }, "SECRET", fn),
    );
    const found = postings(items);
    expect(found.map((p) => p.externalId)).toEqual(["1", "4"]);
    expect(found[0]).toMatchObject({
      posted: null,
      updated: "2026-12-14T00:00:00.0000000",
      city: "Findlay",
      state: "OH",
      country: "US",
      employmentType: null,
    });
    expect(calls[0].body).toEqual({ keywords: "Target", location: "", page: "1", companysearch: "true" });
    expect(items.filter((i) => i.kind === "request").every((i) => i.kind === "request" && i.metered)).toBe(
      true,
    );
  });
  it("Jooble: takes page 1 of every keyword before page 2, within the request limit", async () => {
    const { calls, fn } = api({
      totalCount: 100,
      jobs: [j("1", { location: null, company: null, updated: null, snippet: null, type: null })],
    });
    const items = await drain(
      new JoobleAdapter({ company_names: [] }, "SECRET", fn),
      ctx({ maxRequests: 4 }),
    );
    expect(calls.map((c) => [c.body.keywords, c.body.page])).toEqual([
      ["warehouse", "1"],
      ["forklift", "1"],
      ["order picker", "1"],
      ["warehouse", "2"],
    ]);
    expect(items.at(-1)).toEqual({ kind: "more_left", remaining: null });
    expect(postings(items)).toEqual([expect.objectContaining({ country: "US", companyName: null })]);
    const known = await drain(
      new JoobleAdapter({ company_names: [] }, "SECRET", api({ totalCount: 1, jobs: [j("1")] }).fn),
      ctx({ isKnown: () => Promise.resolve(true) }),
    );
    expect(count(known, "unchanged")).toBe(1);
  });
  it.each([
    [403, "rejected the API key"],
    [404, "no such job board"],
    [429, "request limit reached"],
    [500, "answered HTTP 500"],
    [new Error("https://jooble.org/api/SECRET failed"), "could not be reached"],
    [{ nope: 1 }, "unexpected format"],
  ])("Jooble: explains %p without revealing the key", async (answer, message) => {
    const err = await drain(new JoobleAdapter({ company_names: [] }, "SECRET", api(answer).fn)).catch(
      (e: Error) => e,
    );
    expect((err as Error).message).toContain(message);
    expect((err as Error).message).not.toContain("SECRET");
  });

  it("reads Greenhouse, Lever and SmartRecruiters feeds", async () => {
    const gh = api({
      jobs: [
        {
          id: 8,
          title: "Warehouse Lead ",
          absolute_url: "https://gh.test/8",
          location: { name: "Atlanta, Georgia, United States" },
          first_published: "2026-12-10T10:50:08-04:00",
          content: "&lt;p&gt;Hi&lt;/p&gt;",
        },
        { id: 9, title: "T", absolute_url: "https://gh.test/9" },
      ],
    });
    const g = postings(await drain(new AtsFeedAdapter({ type: "greenhouse", board: "acme" }, gh.fn)));
    expect(g[0]).toMatchObject({
      externalId: "8",
      title: "Warehouse Lead",
      city: "Atlanta",
      state: "GA",
      country: "US",
      posted: "2026-12-10T10:50:08-04:00",
      text: "Hi",
    });
    expect(g[1]).toMatchObject({ posted: null, city: null });

    const lv = api([
      {
        id: "a",
        text: "Picker",
        hostedUrl: "https://lv.test/a",
        createdAt: 1797000000000,
        country: "US",
        categories: { location: "Reno, NV", commitment: "Full-time" },
        descriptionPlain: "Pick\n orders",
      },
      { id: "b", text: "Packer", hostedUrl: "https://lv.test/b" },
    ]);
    const l = postings(await drain(new AtsFeedAdapter({ type: "lever", board: "acme" }, lv.fn)));
    expect(l[0]).toMatchObject({
      city: "Reno",
      state: "NV",
      country: "US",
      posted: 1797000000000,
      text: "Pick orders",
      employmentType: "Full-time",
    });
    expect(l[1]).toMatchObject({ posted: null, country: null, employmentType: null });

    const sr = (n: number, o = {}) => ({
      id: String(n),
      name: "Loader",
      releasedDate: "2026-12-15T17:10:47.405Z",
      company: { identifier: "Acme", name: "Acme" },
      location: { city: "Plymouth", region: "MI", country: "us" },
      ...o,
    });
    const s = api({ totalFound: 2, content: [sr(1)] }, { totalFound: 2, content: [] });
    const adapter = new AtsFeedAdapter({ type: "smartrecruiters", board: "Acme" }, s.fn);
    expect(postings(await drain(adapter))).toEqual([
      expect.objectContaining({ url: "https://jobs.smartrecruiters.com/Acme/1", state: "MI", country: "US" }),
    ]);
    expect(s.calls).toHaveLength(2);
    const foreign = api({
      totalFound: 5,
      content: [
        sr(1, { location: { city: "Cluj", region: "CJ", country: "ro" } }),
        sr(2, { location: null, releasedDate: null, company: { identifier: "A" } }),
      ],
    });
    const items = await drain(
      new AtsFeedAdapter({ type: "smartrecruiters", board: "A" }, foreign.fn),
      ctx({ maxRequests: 1, isKnown: (u) => Promise.resolve(u.endsWith("/2")) }),
    );
    expect(items.map((i) => i.kind)).toEqual(["request", "posting", "unchanged", "more_left"]);
    expect(postings(items)[0]).toMatchObject({ state: "CJ", country: "RO" });
  });
});

describe("JobSourceRegistry", () => {
  const env = (fake: boolean) => ({ get: () => fake }) as unknown as ConfigService<never, true>;
  const src = { name: "S", companyName: "Acme" };
  const reg = (patch?: Parameters<typeof makeProvidersConfig>[0], fake = false) =>
    new JobSourceRegistry(makeProvidersConfig(patch), env(fake), {} as PoliteFetchService);
  const jooble = { type: "jooble", company_names: [] } as const;
  const key = process.env.JOOBLE_API_KEY;
  afterEach(() => {
    if (key === undefined) delete process.env.JOOBLE_API_KEY;
    else process.env.JOOBLE_API_KEY = key;
  });

  it("builds each adapter and knows which ones read a website", () => {
    process.env.JOOBLE_API_KEY = "k";
    const pages = { type: "job_pages", sitemaps: [], list_pages: [], url_contains: "/job/" } as const;
    const jibe = { type: "jibe", base_url: "https://x.test" } as const;
    const lever = { type: "lever", board: "b" } as const;
    expect([jooble, pages, jibe, lever].map((a) => reg().build(src, { ...a } as never).type)).toEqual([
      "jooble",
      "job_pages",
      "jibe",
      "lever",
    ]);
    expect([jooble, pages, jibe, lever].map((a) => JobSourceRegistry.readsWebsite(a as never))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
  it("says what is missing for Jooble", () => {
    delete process.env.JOOBLE_API_KEY;
    expect(() => reg().build(src, { ...jooble, company_names: [] })).toThrow("JOOBLE_API_KEY is not set");
    expect(() =>
      reg((c) => (c.job_feeds.jooble.enabled = false)).build(src, { ...jooble, company_names: [] }),
    ).toThrow("turned off");
  });
  it("uses the offline source when SEARCH_FAKE is on", async () => {
    const fake = reg(undefined, true).build(src, { ...jooble, company_names: [] });
    expect(fake).toBeInstanceOf(FakeJobSourceAdapter);
    expect(postings(await drain(fake))).toHaveLength(6);
    expect(
      postings(await drain(new FakeJobSourceAdapter("S", null), ctx({ maxRequests: 2 })))[0].companyName,
    ).toBe("Acme Distribution");
    expect(count(await drain(fake, ctx({ isKnown: () => Promise.resolve(true) })), "unchanged")).toBe(6);
  });
});
