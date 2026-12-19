import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DirectedRun, JobPosting, TargetSource } from "@/lib/types";
import { meResponse, mockApi, renderAt, SUPER_ADMIN } from "@/test/render";

const PROJECT = { id: "p", slug: "warehousejobs", name: "WarehouseJobs.com" };
const source = (o: Partial<TargetSource> = {}): TargetSource => ({
  id: "s1",
  projectSlug: "warehousejobs",
  origin: "config",
  name: "UPS",
  kind: "employer",
  url: "https://www.jobs-ups.com/us/en",
  companyName: "UPS",
  companyDomain: "ups.com",
  countries: ["US"],
  locations: [],
  keywords: [],
  schedule: null,
  active: true,
  adapter: { type: "job_pages" },
  adapterPinned: true,
  termsStatus: "unreviewed",
  termsUrl: null,
  termsNote: null,
  termsBy: null,
  termsAt: null,
  support: "supported",
  supportReason: null,
  robots: "allowed",
  hasPostedDate: true,
  surveyedAt: "2026-12-15T12:00:00Z",
  createdAt: "2026-12-15T12:00:00Z",
  updatedAt: "2026-12-15T12:00:00Z",
  ...o,
});
const TARGET = source({
  id: "s2",
  name: "Target",
  termsStatus: "restricted",
  termsUrl: "https://t.test/terms",
  termsNote: "Terms prohibit scraping.",
  support: "unsupported",
  supportReason: "The site's terms prohibit automated collection.",
  adapter: null,
});
const run = (o: Partial<DirectedRun> = {}): DirectedRun => ({
  id: "r1",
  sourceId: "s1",
  sourceName: "UPS",
  projectSlug: "warehousejobs",
  status: "completed",
  trigger: "manual",
  requestedBy: "ops@warehousejobs.com",
  pagesFetched: 14,
  apiRequests: 0,
  found: 10,
  fresh: 3,
  undated: 1,
  stale: 6,
  notRelevant: 2,
  unchanged: 5,
  blockedRobots: 0,
  note: "12 left for the next run.",
  error: null,
  startedAt: "2026-12-15T12:00:00Z",
  finishedAt: "2026-12-15T12:00:28Z",
  createdAt: "2026-12-15T12:00:00Z",
  ...o,
});
const job = (o: Partial<JobPosting> = {}): JobPosting => ({
  id: "j1",
  projectSlug: "warehousejobs",
  sourceId: "s1",
  sourceName: "UPS",
  origin: "directed",
  closedAt: null,
  externalId: "1",
  url: "https://u.test/1",
  title: "Warehouse Worker",
  companyName: "UPS",
  companyDomain: "ups.com",
  companyId: "c1",
  city: "Reno",
  state: "NV",
  country: "US",
  postedOn: "2026-12-14",
  sourceUpdatedOn: null,
  freshness: "fresh",
  employmentType: null,
  excerpt: "Load trucks",
  contactName: "Dana Reyes",
  contactEmail: "dana@ups.com",
  contactPhone: "+17135550142",
  score: 0.9,
  adapter: "job_pages",
  runId: "r1",
  firstSeenAt: "2026-12-15T12:00:00Z",
  lastSeenAt: "2026-12-15T12:00:00Z",
  hiringContact: null,
  ...o,
});
const page = (data: unknown[], totalPages = 1) => ({
  status: 200,
  body: { data, meta: { total: data.length, page: 1, pageSize: 50, totalPages } },
});
const base = (sources: TargetSource[], runs: DirectedRun[] = []) => ({
  "/v1/projects/warehousejobs/target-sources": { status: 200, body: sources },
  "/v1/projects": { status: 200, body: [PROJECT] },
  "/v1/directed-runs": page(runs),
  "/v1/enrichment/usage": {
    status: 200,
    body: {
      provider: "apollo",
      enabled: true,
      configured: true,
      usingFake: false,
      creditsPerMonth: 2000,
      usedThisMonth: 12,
      remaining: 1988,
      monthStart: "2026-12-01T00:00:00Z",
      byRun: [],
    },
  },
});

describe("directed searches", () => {
  it("shows which sites can be read, and why not", async () => {
    mockApi({
      "/v1/me": meResponse(),
      ...base(
        [
          source(),
          TARGET,
          source({
            id: "s3",
            name: "New",
            support: "pending",
            origin: "ui",
            kind: "job_board",
            locations: ["TX"],
          }),
          source({ id: "s4", name: "Off", active: false, termsStatus: "allowed" }),
        ],
        [run(), run({ id: "r2", trigger: "schedule", error: "feed gone", status: "failed" })],
      ),
    });
    renderAt("/directed");
    expect(await screen.findByRole("button", { name: "Search UPS" })).toBeEnabled();
    for (const n of ["Target", "New", "Off"])
      expect(screen.getByRole("button", { name: `Search ${n}` })).toBeDisabled();
    expect(screen.getByText("Prohibits collection")).toBeInTheDocument();
    expect(screen.getByText("Checking…")).toBeInTheDocument();
    expect(await screen.findByText("12 left for the next run.")).toBeInTheDocument();
    expect(screen.getByText("feed gone")).toBeInTheDocument();
    expect(screen.queryByText("Record a decision")).not.toBeInTheDocument(); // super admins only
  });

  it("starts a search, re-checks, toggles and shows refusals", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/target-sources/s1/runs": {
        status: 409,
        body: { error: { code: "CONFLICT", message: '"UPS" already has a run in progress' } },
      },
      "POST /v1/target-sources/s1/check": { status: 202, body: source({ support: "pending" }) },
      "PATCH /v1/target-sources/s1": { status: 200, body: source({ active: false }) },
      ...base([source()]),
    });
    renderAt("/directed");
    await userEvent.click(await screen.findByRole("button", { name: "Search UPS" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already has a run");
    await userEvent.click(screen.getByRole("button", { name: "Check UPS again" }));
    await userEvent.click(screen.getByRole("button", { name: "Deactivate UPS" }));
    await waitFor(() =>
      expect(calls.filter((c) => ["POST", "PATCH"].includes(c.init?.method ?? "")).map((c) => c.url)).toEqual(
        ["/api/v1/target-sources/s1/runs", "/api/v1/target-sources/s1/check", "/api/v1/target-sources/s1"],
      ),
    );
  });

  it("adds a site and lists what is wrong with it", async () => {
    let status = 422;
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/projects/warehousejobs/target-sources": () =>
        status === 422
          ? {
              status,
              body: {
                error: {
                  code: "VALIDATION_FAILED",
                  message: "Invalid target source",
                  details: { issues: ["url: must be a public web address"] },
                },
              },
            }
          : { status, body: source() },
      ...base([]),
    });
    renderAt("/directed");
    expect(await screen.findByText("No sites yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add site" }));
    await userEvent.type(screen.getByLabelText("Name"), "Acme");
    await userEvent.type(screen.getByLabelText(/Careers page/), "careers.acme.com");
    await userEvent.type(screen.getByLabelText("Company website"), "acme.com");
    await userEvent.type(screen.getByLabelText(/Only these states/), "TX\nReno, NV");
    await userEvent.click(screen.getByRole("button", { name: "Add and check" }));
    expect(await screen.findByText("url: must be a public web address")).toBeInTheDocument();
    status = 201;
    await userEvent.click(screen.getByRole("button", { name: "Add and check" }));
    await waitFor(() => expect(screen.queryByLabelText("Name")).not.toBeInTheDocument());
    expect(JSON.parse(String(calls.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({
      name: "Acme",
      url: "careers.acme.com",
      kind: "employer",
      companyName: "Acme",
      companyDomain: "acme.com",
      locations: ["TX", "Reno, NV"],
    });
  });

  it("lets a super admin clear a site only with a basis", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "PUT /v1/target-sources/s2/terms": { status: 200, body: TARGET },
      ...base([TARGET]),
    });
    renderAt("/directed");
    await userEvent.click(await screen.findByRole("button", { name: "Record a decision" }));
    expect(screen.getByRole("button", { name: "Clear it" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Mark prohibited" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Basis/), "Written permission");
    await userEvent.click(screen.getByRole("button", { name: "Clear it" }));
    await waitFor(() =>
      expect(JSON.parse(String(calls.find((c) => c.init?.method === "PUT")!.init!.body))).toEqual({
        status: "allowed",
        note: "Written permission",
      }),
    );
  });

  it("reports loading problems", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/projects/b/target-sources": { status: 200, body: [] },
      "/v1/projects/warehousejobs/target-sources": {
        status: 500,
        body: { error: { code: "INTERNAL", message: "sources broke" } },
      },
      "/v1/projects": { status: 200, body: [PROJECT, { ...PROJECT, slug: "b", name: "B" }] },
      "/v1/directed-runs": { status: 500, body: { error: { code: "INTERNAL", message: "runs broke" } } },
    });
    renderAt("/directed");
    expect(await screen.findByText("sources broke")).toBeInTheDocument();
    expect(await screen.findByText("runs broke")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Project"), "b");
    expect(screen.getByLabelText("Project")).toHaveValue("b");
  });
});

describe("job postings", () => {
  it("lists fresh jobs with contacts and filters them", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      ...base([source()]),
      "/v1/job-postings": page(
        [
          job(),
          job({
            id: "j2",
            title: "Picker",
            companyId: null,
            companyName: null,
            city: null,
            state: null,
            postedOn: null,
            sourceUpdatedOn: "2026-12-13",
            contactName: null,
            contactEmail: null,
            contactPhone: null,
            excerpt: null,
          }),
        ],
        2,
      ),
    });
    renderAt("/job-postings?source=s1");
    const row = (await screen.findByText("Warehouse Worker")).closest("tr")!;
    expect(within(row).getByText("Dana Reyes")).toBeInTheDocument();
    expect(within(row).getByText("(713) 555-0142")).toBeInTheDocument();
    expect(within(row).getByText(/Dec 14, 2026/)).toBeInTheDocument(); // the day as posted, in any time zone
    expect(within(row).getByRole("link", { name: "UPS" })).toHaveAttribute("href", "/companies/c1");
    expect(
      within(screen.getByText("Picker").closest("tr")!).getByText("Not looked up yet"),
    ).toBeInTheDocument();
    expect(screen.getByText("no posted date")).toBeInTheDocument();
    const last = () =>
      new URL(calls.filter((c) => c.url.includes("job-postings")).at(-1)!.url, "http://x").searchParams;
    expect([last().get("sourceId"), last().get("freshness")]).toEqual(["s1", "fresh"]);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(last().get("page")).toBe("2"));
    await userEvent.selectOptions(screen.getByLabelText("Contact"), "true");
    await waitFor(() => expect([last().get("hasContact"), last().get("page")]).toEqual(["true", "1"]));
    await userEvent.selectOptions(screen.getByLabelText("Found on"), "company_site");
    await waitFor(() => expect(last().get("origin")).toBe("company_site"));
  });

  it("reads the jobs of every crawled company on request", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      ...base([]),
      "POST /v1/company-jobs/read-all": { status: 202, body: { queued: 12 } },
      "/v1/job-postings": page([]),
    });
    renderAt("/job-postings");
    await userEvent.click(await screen.findByRole("button", { name: "Read all companies' jobs" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Reading the jobs of 12 crawled companies.");
    expect(calls.find((c) => c.init?.method === "POST")?.init?.body).toBe(
      JSON.stringify({ projectSlug: "warehousejobs" }),
    );
  });

  it("handles none and errors", async () => {
    mockApi({ "/v1/me": meResponse(), ...base([]), "/v1/job-postings": page([]) });
    const { unmount } = renderAt("/job-postings");
    expect(await screen.findByText("No job postings match")).toBeInTheDocument();
    unmount();
    mockApi({
      "/v1/me": meResponse(),
      ...base([]),
      "/v1/job-postings": { status: 500, body: { error: { code: "INTERNAL", message: "jobs broke" } } },
    });
    renderAt("/job-postings");
    expect(await screen.findByText("jobs broke")).toBeInTheDocument();
  });
});
