import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import { displayValue } from "./site-findings";
import type { Finding } from "@/lib/types";

const site = { id: "s1", domain: "acme.com", status: "done", robotsDecision: "allowed", crawlDelaySeconds: null, pagesFetched: 2, lastCrawledAt: null, blockedReason: null, lastError: null, companyId: "c1", projects: ["warehousejobs"], createdAt: "x", updatedAt: "x" };
const src = [{ pageId: "p1", url: "https://acme.com/contact", pageType: "contact" }];
const f = (o: Partial<Finding>): Finding => ({ kind: "email", value: "x", data: {}, confidence: 0.95, evidence: "ev", method: "mailto", sources: src, ...o });
const findings = {
  siteId: "s1",
  domain: "acme.com",
  pages: [
    { pageId: "p1", url: "https://acme.com/contact", pageType: "contact", status: "done", reason: null, findingCount: 4, extractedAt: "2026-12-14T10:00:00Z" },
    { pageId: "p2", url: "https://acme.com/", pageType: "home", status: "skipped", reason: "The page's HTML was not stored.", findingCount: 0, extractedAt: null },
  ],
  findings: [
    f({ kind: "company_name", value: "Acme Logistics", method: "jsonld" }),
    f({ value: "hr@acme.com", data: { role: "hiring", generic: true, sameSite: true }, evidence: "Careers: hr@acme.com" }),
    f({ value: "jane.smith@gmail.com", data: { generic: false, sameSite: false }, confidence: 0.55, method: "text" }),
    f({ kind: "phone", value: "+17135550142", data: { fax: true, role: "fax" }, confidence: 0.7, method: "text" }),
    f({ kind: "social", value: "https://linkedin.com/company/acme", data: { network: "linkedin" }, method: "anchor" }),
  ],
};

describe("site findings", () => {
  it("shows what was extracted, with evidence, roles and confidence, and links to the company", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/sites/s1/findings": { status: 200, body: findings },
      "/v1/sites/s1/pages": { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 50, totalPages: 0 } } },
      "/v1/sites/s1": { status: 200, body: site },
    });
    renderAt("/sites/s1");
    const emails = await screen.findByRole("region", { name: "Emails" });
    expect(within(emails).getByText("hr@acme.com")).toBeInTheDocument();
    expect(within(emails).getByText("hiring")).toBeInTheDocument();
    expect(within(emails).getByText("generic inbox")).toBeInTheDocument();
    expect(within(emails).getByText("other domain")).toBeInTheDocument();
    expect(within(emails).getByText("“Careers: hr@acme.com”")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Phones" })).getByText("(713) 555-0142")).toBeInTheDocument();
    expect(screen.getByText("55%")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 page could not be read: The page's HTML was not stored.");
    expect(screen.getByText(/1 of 2 pages read/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open company" })).toHaveAttribute("href", "/companies/c1");
  });

  it("re-extracts on request and shows errors", async () => {
    let posts = 0;
    mockApi({
      "/v1/me": meResponse(),
      "POST /v1/sites/s1/extract": () => (++posts === 1 ? { status: 200, body: findings } : { status: 500, body: { error: { code: "X", message: "Storage is down" } } }),
      "/v1/sites/s1/findings": { status: 200, body: { ...findings, pages: [], findings: [] } },
      "/v1/sites/s1/pages": { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 50, totalPages: 0 } } },
      "/v1/sites/s1": { status: 200, body: { ...site, companyId: null } },
    });
    renderAt("/sites/s1");
    expect(await screen.findByText("No pages to read")).toBeInTheDocument();
    expect(screen.getByText("Not built yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Re-extract" }));
    expect(await screen.findByText("hr@acme.com")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Re-extract" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Storage is down"));
  });

  it("formats addresses, people and segment hints", () => {
    expect(displayValue(f({ kind: "address", value: "k", data: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701", country: "US" } }))).toBe("1 Main St, Austin, TX 78701, US");
    expect(displayValue(f({ kind: "person", value: "https://linkedin.com/in/x", data: { name: "Bo Li", title: "CEO" } }))).toBe("Bo Li, CEO");
    expect(displayValue(f({ kind: "person", value: "https://linkedin.com/in/x", data: {} }))).toBe("https://linkedin.com/in/x");
    expect(displayValue(f({ kind: "segment_hint", value: "staffing_agency" }))).toBe("Looks like a staffing agency");
    expect(displayValue(f({ kind: "segment_hint", value: "other" }))).toBe("other");
  });
});
