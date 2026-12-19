import { detectJobBoard } from "@domains/discovery/domain/job-boards";
import { jobPostingsFromHtml } from "@domains/discovery/domain/posting";
import {
  AtsFeedAdapter,
  WorkdayAdapter,
  workdayPostedDay,
} from "@domains/discovery/adapters/job-api.adapters";
import type {
  JobSourceAdapter,
  JobSourceContext,
  JobSourceItem,
} from "@domains/discovery/adapters/job-source.port";
import { jobAdapterSchema } from "@domains/projects/domain/project-config.schema";

const ctx = (o: Partial<JobSourceContext> = {}): JobSourceContext => ({
  keywords: ["warehouse"],
  window: { from: "2026-12-12", to: "2026-12-18" },
  timeZone: "America/Chicago",
  maxRequests: 10,
  isKnown: () => Promise.resolve(false),
  ...o,
});
const drain = async (a: JobSourceAdapter, c = ctx()): Promise<JobSourceItem[]> => {
  const out: JobSourceItem[] = [];
  for await (const i of a.postings(c)) out.push(i);
  return out;
};
const postings = (items: JobSourceItem[]) => items.flatMap((i) => (i.kind === "posting" ? [i.posting] : []));
/** A JSON API: answers in order (the last repeats); records each URL and request body. */
const api = (...answers: object[]) => {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const fn = (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
    });
    return Promise.resolve(new Response(JSON.stringify(answers[Math.min(calls.length, answers.length) - 1])));
  };
  return { fn, calls };
};

describe("detectJobBoard", () => {
  it.each([
    ["https://boards.greenhouse.io/acme/jobs/123", { type: "greenhouse", board: "acme" }, "Greenhouse: acme"],
    ["https://job-boards.greenhouse.io/acme", { type: "greenhouse", board: "acme" }, "Greenhouse: acme"],
    [
      "https://boards.greenhouse.io/embed/job_board?for=acme",
      { type: "greenhouse", board: "acme" },
      "Greenhouse: acme",
    ],
    ["https://jobs.lever.co/acme/abc-123", { type: "lever", board: "acme" }, "Lever: acme"],
    [
      "https://careers.smartrecruiters.com/AcmeCo",
      { type: "smartrecruiters", board: "AcmeCo" },
      "SmartRecruiters: AcmeCo",
    ],
    ["https://jobs.ashbyhq.com/acme/1b2c", { type: "ashby", board: "acme" }, "Ashby: acme"],
    [
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Picker_R1",
      { type: "workday", host: "acme.wd5.myworkdayjobs.com", tenant: "acme", site: "External" },
      "Workday: acme/External",
    ],
    [
      "https://acme.wd1.myworkdayjobs.com/Careers",
      { type: "workday", host: "acme.wd1.myworkdayjobs.com", tenant: "acme", site: "Careers" },
      "Workday: acme/Careers",
    ],
  ])("reads %s", (url, adapter, label) => {
    const b = detectJobBoard(url);
    expect(b).toMatchObject({ supported: true, adapter, label });
    // Every detected board is a valid adapter config, so the registry can build it.
    expect(jobAdapterSchema.safeParse((b as { adapter: unknown }).adapter).success).toBe(true);
  });

  it("gives the same key for links to the same board", () => {
    expect(detectJobBoard("https://jobs.lever.co/Acme/1")?.key).toBe(
      detectJobBoard("https://jobs.lever.co/acme")?.key,
    );
  });

  it.each([
    ["https://careers-acme.icims.com/jobs/search", "iCIMS"],
    ["https://acme.taleo.net/careersection/2/jobsearch.ftl", "Taleo"],
    ["https://recruiting.ultipro.com/ACM1000/JobBoard/x", "UKG"],
    ["https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html", "ADP"],
    ["https://acme.wd5.myworkdayjobs.com/", "Workday"],
    ["https://boards.eu.greenhouse.io/acme", "Greenhouse EU"],
  ])("names %s as a board it can't read yet", (url, name) => {
    expect(detectJobBoard(url)).toMatchObject({ supported: false, name });
  });

  it.each([
    "https://acme.com/careers",
    "mailto:jobs@acme.com",
    "not a url",
    "https://boards.greenhouse.io/",
    "ftp://jobs.lever.co/acme",
  ])("ignores %s", (url) => {
    expect(detectJobBoard(url)).toBeNull();
  });
});

describe("jobPostingsFromHtml", () => {
  it("takes every JobPosting on a page, its own URL when it has one, up to the limit", () => {
    const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
    const html =
      ld({
        "@graph": [
          {
            "@type": "JobPosting",
            title: "Picker",
            url: "https://acme.com/jobs/1",
            datePosted: "2026-12-15",
          },
        ],
      }) +
      ld([
        { "@type": "JobPosting", title: "Loader" },
        { "@type": "Organization", name: "Acme" },
      ]) +
      ld({ "@type": "JobPosting", title: "Packer", url: "javascript:void(0)" }) +
      `<script type="application/ld+json">{not json</script>`;
    const all = jobPostingsFromHtml(html, "https://acme.com/careers");
    expect(all.map((p) => [p.title, p.url])).toEqual([
      ["Picker", "https://acme.com/jobs/1"],
      ["Loader", "https://acme.com/careers"],
      ["Packer", "https://acme.com/careers"],
    ]);
    expect(jobPostingsFromHtml(html, "https://acme.com/careers", 2)).toHaveLength(2);
    expect(jobPostingsFromHtml("<p>No jobs</p>", "https://acme.com")).toEqual([]);
  });
});

describe("Workday", () => {
  it.each([
    ["Posted Today", "2026-12-18"],
    ["Posted Yesterday", "2026-12-17"],
    ["Posted 3 Days Ago", "2026-12-15"],
    ["Posted 1 Day Ago", "2026-12-17"],
    ["Posted 30+ Days Ago", null],
    [null, null],
  ])("reads %j as %s", (text, day) => {
    expect(workdayPostedDay(text, "2026-12-18")).toBe(day);
  });

  it("pages through the site's listing, 20 at a time, and stops at the request limit", async () => {
    const page = (n: number, total: number) => ({
      total,
      jobPostings: Array.from({ length: n }, (_, i) => ({
        title: ` Warehouse Associate ${i} `,
        externalPath: `/job/Austin-TX/Associate_R${i}`,
        locationsText: i === 0 ? "2 Locations" : "Austin, TX",
        postedOn: "Posted 2 Days Ago",
        bulletFields: [`R${i}`],
      })),
    });
    const wd = api(page(20, 45), page(20, 45), page(5, 45));
    const cfg = { host: "acme.wd5.myworkdayjobs.com", tenant: "acme", site: "External" };
    const items = await drain(new WorkdayAdapter(cfg, wd.fn));
    expect(wd.calls).toHaveLength(3);
    expect(wd.calls[0]).toMatchObject({
      url: "https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs",
      method: "POST",
      body: { limit: 20, offset: 0, searchText: "" },
    });
    expect(wd.calls[2].body.offset).toBe(40);
    const all = postings(items);
    expect(all).toHaveLength(45);
    expect(all[1]).toMatchObject({
      externalId: "R1",
      url: "https://acme.wd5.myworkdayjobs.com/External/job/Austin-TX/Associate_R1",
      title: "Warehouse Associate 1",
      city: "Austin",
      state: "TX",
      posted: "2026-12-16",
    });
    // "2 Locations" is not a place.
    expect(all[0]).toMatchObject({ city: null, state: null });

    const limited = await drain(new WorkdayAdapter(cfg, api(page(20, 100)).fn), ctx({ maxRequests: 2 }));
    expect(limited.at(-1)).toEqual({ kind: "more_left", remaining: null });
    expect(postings(limited)).toHaveLength(40);
  });
});

describe("Ashby", () => {
  it("reads the public job board, skipping unlisted jobs", async () => {
    const ashby = api({
      jobs: [
        {
          id: "a1",
          title: "Forklift Operator",
          location: "Dallas, TX",
          publishedAt: "2026-12-16T15:00:00Z",
          jobUrl: "https://jobs.ashbyhq.com/acme/a1",
          employmentType: "FullTime",
          descriptionPlain: "Drive  forklifts.",
          address: {
            postalAddress: {
              addressLocality: "Dallas",
              addressRegion: "Texas",
              addressCountry: "United States",
            },
          },
        },
        { id: "a2", title: "Hidden", jobUrl: "https://jobs.ashbyhq.com/acme/a2", isListed: false },
      ],
    });
    const all = postings(await drain(new AtsFeedAdapter({ type: "ashby", board: "acme" }, ashby.fn)));
    expect(ashby.calls[0].url).toBe(
      "https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=false",
    );
    expect(all).toEqual([
      expect.objectContaining({
        externalId: "a1",
        url: "https://jobs.ashbyhq.com/acme/a1",
        city: "Dallas",
        state: "TX",
        country: "US",
        posted: "2026-12-16T15:00:00Z",
        employmentType: "FullTime",
        text: "Drive forklifts.",
      }),
    ]);
  });
});
