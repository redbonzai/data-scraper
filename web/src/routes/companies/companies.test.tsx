import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import type { Company, CompanySummary } from "@/lib/types";

const summary = (o: Partial<CompanySummary> = {}): CompanySummary => ({
  id: "c1", name: "Acme Logistics", domain: "acme.com", segment: "staffing_agency", country: "US", city: "Houston", region: "US",
  personalData: "full", hasEmail: true, hasPhone: false, hiring: true, pipelineStage: null, projects: ["warehousejobs"], firstFoundAt: "2026-12-14T10:00:00Z", ...o,
});
const meta = (total: number) => ({ total, page: 1, pageSize: 50, totalPages: 1 });
const prov = [{ pageId: "p1", url: "https://acme.com/contact", source: "scrape", confidence: 0.95, evidence: "Email HR", observedAt: "x" }];
const company: Company = {
  ...summary(),
  description: "3PL in Texas",
  lastExtractedAt: "2026-12-14T10:00:00Z",
  locations: [{ id: "l1", line1: "1 Main St", line2: null, city: "Houston", region: "TX", postalCode: "77011", country: "US", isHq: true }],
  contactPoints: [
    { id: "cp1", type: "email", value: "jane.smith@acme.com", role: null, verified: false, suppressed: false, confidence: 0.95, contactId: "k1", provenance: prov },
    { id: "cp2", type: "phone", value: "+17135550142", role: "sales", verified: false, suppressed: true, confidence: 0.9, contactId: null, provenance: [] },
    { id: "cp3", type: "linkedin", value: "https://linkedin.com/company/acme", role: null, verified: false, suppressed: false, confidence: 0.9, contactId: null, provenance: [{ ...prov[0]!, url: null }] },
  ],
  hiringSignals: [
    { id: "h1", roleTitle: "Forklift Operator", pageId: "p1", url: "https://acme.com/jobs/1", firstSeenAt: "x", lastSeenAt: "2026-12-14T10:00:00Z" },
    { id: "h2", roleTitle: "Picker", pageId: null, url: null, firstSeenAt: "x", lastSeenAt: "2026-12-14T10:00:00Z" },
  ],
  contacts: [{ id: "k1", companyId: "c1", companyName: "Acme Logistics", name: "Jane Smith", title: "HR Director", country: "US", hasEmail: true, hasPhone: false, suppressed: true }],
  sources: [],
};

describe("companies", () => {
  it("lists companies with reach icons and filters", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "/v1/companies": { status: 200, body: { data: [summary(), summary({ id: "c2", name: "Midlands Fulfilment", personalData: "generic_inboxes_only", city: null, country: null, hiring: false })], meta: meta(2) } },
    });
    renderAt("/companies");
    expect(await screen.findByRole("link", { name: "Acme Logistics" })).toHaveAttribute("href", "/companies/c1");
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
      expect(calls.at(-1)?.url).toBe("/api/v1/companies?q=acme&segment=staffing_agency&hasEmail=true&hasPhone=false&hiring=true&sort=name&page=1&pageSize=50"),
    );
  });

  it("explains an empty list", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/companies": { status: 200, body: { data: [], meta: meta(0) } } });
    renderAt("/companies");
    expect(await screen.findByText("No companies yet")).toBeInTheDocument();
  });

  it("shows a company with points, evidence, people, locations and hiring signals", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/companies/c1": { status: 200, body: company } });
    renderAt("/companies/c1");
    expect(await screen.findByRole("heading", { name: /Acme Logistics/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "jane.smith@acme.com" })).toHaveAttribute("href", "mailto:jane.smith@acme.com");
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
      "/v1/companies/c2": { status: 200, body: { ...company, id: "c2", domain: null, description: null, hiring: false, personalData: "generic_inboxes_only", region: null, city: null, country: null, contacts: [], locations: [], hiringSignals: [], contactPoints: [], projects: [] } },
    });
    renderAt("/companies/c2");
    expect(await screen.findByText("generic inboxes only")).toBeInTheDocument();
    expect(screen.getByText("Not kept for this region (generic inboxes only).")).toBeInTheDocument();
    expect(screen.getByText("No addresses found")).toBeInTheDocument();
    expect(screen.getByText("No open roles seen")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });
});
