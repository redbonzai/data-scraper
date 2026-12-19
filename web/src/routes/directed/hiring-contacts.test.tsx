import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import type { HiringContact, JobPosting } from "@/lib/types";

const contact = (o: Partial<HiringContact> = {}): HiringContact => ({
  postingId: "j1",
  status: "found",
  source: "enrichment",
  name: "Jordan Reyes",
  title: "Senior Recruiter",
  email: "jordan@ups.com",
  emailStatus: "verified",
  phone: "+17135550142",
  companyId: "c1",
  contactId: "k1",
  reason: null,
  credits: 1,
  steps: [
    "Company site: not crawled yet",
    "Apollo: 2 matching people at ups.com near Reno, Nevada",
    "Apollo: Jordan Reyes, Senior Recruiter",
  ],
  resolvedAt: "2026-12-15T12:00:00Z",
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
  excerpt: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  score: 0.9,
  adapter: "job_pages",
  runId: "r1",
  firstSeenAt: "2026-12-15T12:00:00Z",
  lastSeenAt: "2026-12-15T12:00:00Z",
  hiringContact: null,
  ...o,
});
const page = (data: unknown[]) => ({
  status: 200,
  body: { data, meta: { total: data.length, page: 1, pageSize: 50, totalPages: 1 } },
});
const usage = (o: Record<string, unknown> = {}) => ({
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
    ...o,
  },
});
const base = {
  "/v1/me": meResponse(),
  "/v1/projects/warehousejobs/target-sources": { status: 200, body: [] },
  "/v1/projects": { status: 200, body: [{ slug: "warehousejobs", name: "WarehouseJobs.com" }] },
};

describe("hiring contacts on job postings", () => {
  it("shows each posting's contact, where it came from, and how it was found", async () => {
    mockApi({
      ...base,
      "/v1/enrichment/usage": usage(),
      "/v1/job-postings": page([
        job({ hiringContact: contact() }),
        job({
          id: "j2",
          title: "Picker",
          hiringContact: contact({
            postingId: "j2",
            status: "none",
            source: null,
            name: null,
            title: null,
            email: null,
            phone: null,
            reason: "Apollo has no recruiter with a verified email at ups.com",
            credits: 0,
            steps: [],
          }),
        }),
        job({
          id: "j3",
          title: "Loader",
          hiringContact: contact({
            postingId: "j3",
            source: "inbox",
            name: null,
            title: "Company inbox",
            email: "info@ups.com",
            phone: null,
            credits: 0,
            steps: [],
          }),
        }),
        job({ id: "j4", title: "Packer", contactName: "Dana Ruiz", contactEmail: "dana@ups.com" }),
        job({ id: "j5", title: "Driver", freshness: "stale" }),
      ]),
    });
    renderAt("/job-postings");
    const r1 = (await screen.findByText("Warehouse Worker")).closest("tr")!;
    expect(within(r1).getByText("Jordan Reyes")).toBeInTheDocument();
    expect(within(r1).getByText(", Senior Recruiter")).toBeInTheDocument();
    expect(within(r1).getByRole("link", { name: "jordan@ups.com" })).toHaveAttribute(
      "href",
      "mailto:jordan@ups.com",
    );
    expect(within(r1).getByText("(713) 555-0142")).toBeInTheDocument();
    expect(within(r1).getByText("Apollo")).toBeInTheDocument();
    expect(within(r1).getByText("1 credit")).toBeInTheDocument();
    expect(
      within(r1).getByText("Apollo: 2 matching people at ups.com near Reno, Nevada"),
    ).toBeInTheDocument();
    expect(within(r1).getByRole("button", { name: "Look again" })).toBeInTheDocument();

    const r2 = screen.getByText("Picker").closest("tr")!;
    expect(within(r2).getByText("None found")).toBeInTheDocument();
    expect(within(r2).getByText(/no recruiter with a verified email/)).toBeInTheDocument();
    expect(within(r2).getByRole("button", { name: "Try again" })).toBeInTheDocument();

    const r3 = screen.getByText("Loader").closest("tr")!;
    expect(within(r3).getByText("Company inbox", { selector: "p" })).toBeInTheDocument();
    expect(within(r3).getByText("Company inbox", { selector: "span" })).toBeInTheDocument();

    const r4 = screen.getByText("Packer").closest("tr")!;
    expect(within(r4).getByText("Dana Ruiz")).toBeInTheDocument();
    expect(within(r4).getByRole("button", { name: "Find contact" })).toBeInTheDocument();

    const r5 = screen.getByText("Driver").closest("tr")!;
    expect(within(r5).getByText("Not looked up yet", { selector: "p" })).toBeInTheDocument();
    expect(within(r5).queryByRole("button")).not.toBeInTheDocument(); // only fresh postings are worth credits

    expect(screen.getByText("Apollo credits this month: 12 of 2,000")).toBeInTheDocument();
  });

  it("looks up one posting, and shows when it fails", async () => {
    let calls = 0;
    const { calls: sent } = mockApi({
      ...base,
      "/v1/enrichment/usage": usage(),
      "POST /v1/job-postings/j1/hiring-contact": () =>
        ++calls === 1
          ? { status: 200, body: job({ hiringContact: contact() }) }
          : { status: 500, body: { error: { code: "INTERNAL", message: "Apollo could not be reached" } } },
      "/v1/job-postings": page([job()]),
    });
    renderAt("/job-postings");
    await userEvent.click(await screen.findByRole("button", { name: "Find contact" }));
    await waitFor(() =>
      expect(
        sent.some((c) => c.init?.method === "POST" && c.url.endsWith("/v1/job-postings/j1/hiring-contact")),
      ).toBe(true),
    );
    await userEvent.click(screen.getByRole("button", { name: "Find contact" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Apollo could not be reached");
  });

  it("queues every fresh posting and filters by hiring contact", async () => {
    let n = 0;
    const { calls } = mockApi({
      ...base,
      "/v1/enrichment/usage": usage({ usingFake: true }),
      "POST /v1/job-postings/hiring-contacts": () =>
        ++n === 1
          ? { status: 202, body: { queued: 7 } }
          : n === 2
            ? { status: 202, body: { queued: 0 } }
            : { status: 500, body: { error: { code: "INTERNAL", message: "queue down" } } },
      "/v1/job-postings": page([job()]),
    });
    renderAt("/job-postings");
    expect(await screen.findByText("Fake Apollo (no credits spent)")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Find hiring contacts" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Looking up 7 fresh postings.");
    expect(JSON.parse(String(calls.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({
      projectSlug: "warehousejobs",
    });
    await userEvent.click(screen.getByRole("button", { name: "Find hiring contacts" }));
    expect(await screen.findByText("Every fresh posting has already been looked up.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Find hiring contacts" }));
    expect(await screen.findByText("queue down")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Hiring contact"), "pending");
    await waitFor(() =>
      expect(
        new URL(
          calls.filter((c) => c.url.includes("/v1/job-postings?")).at(-1)!.url,
          "http://x",
        ).searchParams.get("hiringContact"),
      ).toBe("pending"),
    );
  });

  it("says when Apollo is not set up", async () => {
    mockApi({ ...base, "/v1/enrichment/usage": usage({ configured: false }), "/v1/job-postings": page([]) });
    renderAt("/job-postings");
    expect(
      await screen.findByText("Apollo is not set up: only postings and company sites are used"),
    ).toBeInTheDocument();
  });
});
