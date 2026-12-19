import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import type {
  Company,
  CompanyJobRead,
  CompanyJobs,
  CompanySummary,
  CreditEstimate,
  JobPosting,
} from "@/lib/types";

const summary = (o: Partial<CompanySummary> = {}): CompanySummary => ({
  id: "c1",
  name: "Acme Logistics",
  domain: "acme.com",
  segment: "staffing_agency",
  country: "US",
  city: "Houston",
  region: "US",
  personalData: "full",
  hasEmail: true,
  hasPhone: false,
  hiring: true,
  pipelineStage: null,
  projects: ["warehousejobs"],
  firstFoundAt: "2026-12-14T10:00:00Z",
  ...o,
});
const meta = (total: number) => ({ total, page: 1, pageSize: 50, totalPages: 1 });
const prov = [
  {
    pageId: "p1",
    url: "https://acme.com/contact",
    source: "scrape",
    confidence: 0.95,
    evidence: "Email HR",
    observedAt: "x",
  },
];
const company: Company = {
  ...summary(),
  description: "3PL in Texas",
  lastExtractedAt: "2026-12-14T10:00:00Z",
  locations: [
    {
      id: "l1",
      line1: "1 Main St",
      line2: null,
      city: "Houston",
      region: "TX",
      postalCode: "77011",
      country: "US",
      isHq: true,
    },
  ],
  contactPoints: [
    {
      id: "cp1",
      type: "email",
      value: "jane.smith@acme.com",
      role: null,
      verified: false,
      suppressed: false,
      confidence: 0.95,
      contactId: "k1",
      provenance: prov,
    },
    {
      id: "cp2",
      type: "phone",
      value: "+17135550142",
      role: "sales",
      verified: false,
      suppressed: true,
      confidence: 0.9,
      contactId: null,
      provenance: [],
    },
    {
      id: "cp3",
      type: "linkedin",
      value: "https://linkedin.com/company/acme",
      role: null,
      verified: false,
      suppressed: false,
      confidence: 0.9,
      contactId: null,
      provenance: [{ ...prov[0]!, url: null }],
    },
  ],
  hiringSignals: [
    {
      id: "h1",
      roleTitle: "Forklift Operator",
      pageId: "p1",
      url: "https://acme.com/jobs/1",
      firstSeenAt: "x",
      lastSeenAt: "2026-12-14T10:00:00Z",
    },
    {
      id: "h2",
      roleTitle: "Picker",
      pageId: null,
      url: null,
      firstSeenAt: "x",
      lastSeenAt: "2026-12-14T10:00:00Z",
    },
  ],
  contacts: [
    {
      id: "k1",
      companyId: "c1",
      companyName: "Acme Logistics",
      name: "Jane Smith",
      title: "HR Director",
      country: "US",
      hasEmail: true,
      hasPhone: false,
      suppressed: true,
    },
  ],
  sources: [],
};

const posting = (o: Partial<JobPosting> = {}): JobPosting => ({
  id: "j1",
  projectSlug: "warehousejobs",
  sourceId: null,
  sourceName: "Greenhouse: acme",
  origin: "job_board",
  externalId: "1",
  url: "https://boards.greenhouse.io/acme/jobs/1",
  title: "Warehouse Lead",
  companyName: "Acme Logistics",
  companyDomain: "acme.com",
  companyId: "c1",
  city: "Houston",
  state: "TX",
  country: "US",
  postedOn: "2026-12-16",
  sourceUpdatedOn: null,
  freshness: "fresh",
  employmentType: null,
  excerpt: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  score: 0.8,
  adapter: "greenhouse:acme",
  runId: null,
  firstSeenAt: "x",
  lastSeenAt: "x",
  closedAt: null,
  hiringContact: null,
  ...o,
});
const read = (o: Partial<CompanyJobRead> = {}): CompanyJobRead => ({
  projectSlug: "warehousejobs",
  domain: "acme.com",
  siteId: "s1",
  status: "done",
  found: 5,
  kept: 2,
  closed: 1,
  note: null,
  readAt: "2026-12-18T15:00:00Z",
  sources: [
    {
      name: "Company site",
      kind: "company_site",
      status: "read",
      found: 3,
      kept: 1,
      note: "2 job pages opened",
    },
    { name: "Greenhouse: acme", kind: "job_board", status: "read", found: 2, kept: 1, note: null },
    {
      name: "iCIMS (careers-acme.icims.com)",
      kind: "job_board",
      status: "nothing",
      found: 0,
      kept: 0,
      note: "no job listings found on careers-acme.icims.com",
    },
  ],
  ...o,
});
const noJobs = (r: CompanyJobRead | null): CompanyJobs => ({
  read: r,
  postings: { data: [], meta: meta(0) },
});
const estimate = (o: Partial<CreditEstimate> = {}): CreditEstimate => ({
  credits: 2,
  creditsPerMonth: 2000,
  usedThisMonth: 12,
  remaining: 1988,
  available: true,
  reason: null,
  usingFake: false,
  ...o,
});

describe("companies", () => {
  it("shows a company's jobs, where each was read, and reads them again on request", async () => {
    const api = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/company-jobs/read": { status: 202, body: { queued: true, reason: null } },
      "/v1/company-jobs": {
        status: 200,
        body: {
          read: read(),
          postings: {
            data: [
              posting(),
              posting({
                id: "j2",
                title: "Order Picker",
                sourceName: "Company site",
                freshness: "stale",
                postedOn: "2026-10-01",
              }),
            ],
            meta: meta(2),
          },
        },
      },
      "/v1/companies/c1": { status: 200, body: { ...company, hiringSignals: [] } },
    });
    renderAt("/companies/c1");
    expect(await screen.findByRole("link", { name: "Warehouse Lead" })).toHaveAttribute(
      "href",
      "https://boards.greenhouse.io/acme/jobs/1",
    );
    expect(screen.getByText(/2 warehouse-related jobs of 5 found; 1 no longer listed/)).toBeInTheDocument();
    expect(screen.getByText(/: read, 1 of 3 kept \(2 job pages opened\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/: no jobs found \(no job listings found on careers-acme.icims.com\)/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("fresh")).toHaveLength(1);
    expect(
      api.calls.some((c) => c.url.includes("/v1/company-jobs?projectSlug=warehousejobs&domain=acme.com")),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Find jobs in Apollo…" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read jobs again" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Reading this company's site and job boards again",
    );
    expect(api.calls.find((c) => c.init?.method === "POST")?.init?.body).toBe(
      JSON.stringify({ projectSlug: "warehousejobs", domain: "acme.com" }),
    );
  });

  it("finds jobs in Apollo only after showing the cost, and asks again when the cost changed", async () => {
    let tries = 0;
    let quote = estimate();
    const api = mockApi({
      "/v1/me": meResponse(),
      "/v1/company-jobs/apollo-estimate": () => ({ status: 200, body: quote }),
      "POST /v1/company-jobs/apollo": () => {
        if (++tries === 1) {
          quote = estimate({ credits: 1 });
          return {
            status: 409,
            body: { error: { code: "CONFLICT", message: "This now costs 1 Apollo credit; confirm again" } },
          };
        }
        return { status: 200, body: { found: 3, kept: 2, credits: 1, read: read() } };
      },
      "/v1/company-jobs": {
        status: 200,
        body: noJobs(read({ status: "no_jobs", kept: 0, found: 0, sources: [] })),
      },
      "/v1/companies/c1": { status: 200, body: company },
    });
    renderAt("/companies/c1");
    await userEvent.click(await screen.findByRole("button", { name: "Find jobs in Apollo…" }));
    const panel = await screen.findByLabelText("Confirm Apollo spend");
    expect(panel).toHaveTextContent("This uses 2 Apollo credits. 1988 of 2000 left this month.");
    expect(api.calls.some((c) => c.init?.method === "POST")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Find jobs in Apollo (2 Apollo credits)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This now costs 1 Apollo credit; confirm again",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Find jobs in Apollo (1 Apollo credit)" }),
    );
    await waitFor(() =>
      expect(
        api.calls
          .filter((c) => c.init?.method === "POST")
          .map((c) => JSON.parse(String(c.init?.body)).confirmCredits),
      ).toEqual([2, 1]),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Apollo listed 3 jobs; 2 warehouse-related kept. 1 Apollo credit used.",
    );
  });

  it("says why Apollo can't be used, and offers nothing to confirm", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/company-jobs/apollo-estimate": {
        status: 200,
        body: estimate({ available: false, reason: "Monthly Apollo credit cap reached (2000 of 2000 used)" }),
      },
      "/v1/company-jobs": { status: 200, body: noJobs(null) },
      "/v1/companies/c1": { status: 200, body: company },
    });
    renderAt("/companies/c1");
    expect(await screen.findByText(/haven't been read yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Find jobs in Apollo…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Monthly Apollo credit cap reached (2000 of 2000 used)",
    );
    expect(screen.queryByLabelText("Confirm Apollo spend")).not.toBeInTheDocument();
  });

  it("lists companies with reach icons and filters", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "/v1/companies": {
        status: 200,
        body: {
          data: [
            summary(),
            summary({
              id: "c2",
              name: "Midlands Fulfilment",
              personalData: "generic_inboxes_only",
              city: null,
              country: null,
              hiring: false,
            }),
          ],
          meta: meta(2),
        },
      },
    });
    renderAt("/companies");
    expect(await screen.findByRole("link", { name: "Acme Logistics" })).toHaveAttribute(
      "href",
      "/companies/c1",
    );
    expect(screen.getByText("generic only")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Has email")).toHaveLength(2);
    expect(screen.getAllByLabelText("No phone")).toHaveLength(2);
    expect(screen.getByLabelText("No hiring signals")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Search companies"), "acme");
    await userEvent.selectOptions(screen.getByLabelText("Segment"), "staffing_agency");
    await userEvent.selectOptions(screen.getByLabelText("Email"), "true");
    await userEvent.selectOptions(screen.getByLabelText("Phone"), "false");
    await userEvent.selectOptions(screen.getByLabelText("Hiring"), "true");
    await userEvent.selectOptions(screen.getByLabelText("Sort"), "name");
    await waitFor(() =>
      expect(calls.at(-1)?.url).toBe(
        "/api/v1/companies?q=acme&segment=staffing_agency&hasEmail=true&hasPhone=false&hiring=true&sort=name&page=1&pageSize=50",
      ),
    );
  });

  it("explains an empty list", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/companies": { status: 200, body: { data: [], meta: meta(0) } } });
    renderAt("/companies");
    expect(await screen.findByText("No companies yet")).toBeInTheDocument();
  });

  it("shows a company with points, evidence, people, locations and hiring signals", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/company-jobs": { status: 200, body: noJobs(null) },
      "/v1/companies/c1": { status: 200, body: company },
    });
    renderAt("/companies/c1");
    expect(await screen.findByRole("heading", { name: /Acme Logistics/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "jane.smith@acme.com" })).toHaveAttribute(
      "href",
      "mailto:jane.smith@acme.com",
    );
    expect(screen.getByRole("link", { name: "(713) 555-0142" })).toHaveAttribute("href", "tel:+17135550142");
    expect(screen.getByRole("link", { name: "linkedin.com/company/acme" })).toBeInTheDocument();
    expect(screen.getAllByText("suppressed")).toHaveLength(2);
    expect(screen.getAllByText("“Email HR”")).toHaveLength(2);
    expect(screen.getByText("kept (US)")).toBeInTheDocument();
    expect(screen.getByText("1 Main St, Houston, TX 77011, US")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forklift Operator" })).toBeInTheDocument();
    expect(screen.getByText("Picker")).toBeInTheDocument();
    expect(screen.getByText(", HR Director")).toBeInTheDocument();
  });

  it("explains empty sections for a generic-only company", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/companies/c2": {
        status: 200,
        body: {
          ...company,
          id: "c2",
          domain: null,
          description: null,
          hiring: false,
          personalData: "generic_inboxes_only",
          region: null,
          city: null,
          country: null,
          contacts: [],
          locations: [],
          hiringSignals: [],
          contactPoints: [],
          projects: [],
        },
      },
    });
    renderAt("/companies/c2");
    expect(await screen.findByText("generic inboxes only")).toBeInTheDocument();
    expect(screen.getByText("Not kept for this region (generic inboxes only).")).toBeInTheDocument();
    expect(screen.getByText("No addresses found")).toBeInTheDocument();
    expect(screen.getByText("No open roles seen")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });
});
