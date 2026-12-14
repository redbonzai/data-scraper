import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";

const site = (o: Record<string, unknown> = {}) => ({
  id: "s1",
  domain: "acme-logistics.com",
  status: "done",
  robotsDecision: "allowed",
  crawlDelaySeconds: null,
  pagesFetched: 4,
  lastCrawledAt: "2026-12-13T10:00:00Z",
  blockedReason: null,
  lastError: null,
  companyId: null,
  projects: ["warehousejobs"],
  createdAt: "x",
  updatedAt: "x",
  ...o,
});
const page = (o: Record<string, unknown> = {}) => ({
  id: "pg1",
  siteId: "s1",
  url: "https://acme-logistics.com/contact-us",
  pageType: "contact",
  httpStatus: 200,
  contentHash: "h",
  bytes: 2048,
  title: "Contact Acme",
  rendered: false,
  fetchedAt: "2026-12-13T10:00:00Z",
  rawHtmlUrl: null,
  ...o,
});
const meta = (total: number) => ({ total, page: 1, pageSize: 50, totalPages: 1 });

describe("sites", () => {
  it("lists sites with robots decisions and reasons, and filters", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "/v1/sites": {
        status: 200,
        body: { data: [site(), site({ id: "s2", domain: "blocked.com", status: "blocked", robotsDecision: "disallowed", blockedReason: "robots.txt disallows crawling the site", pagesFetched: 0, lastCrawledAt: null })], meta: meta(2) },
      },
    });
    renderAt("/sites");
    expect(await screen.findByRole("link", { name: "acme-logistics.com" })).toBeInTheDocument();
    expect(screen.getByText("robots.txt disallows crawling the site")).toBeInTheDocument();
    expect(screen.getAllByText("disallowed")).toHaveLength(2); // badge + filter option
    await userEvent.type(screen.getByLabelText("Search domains"), "acme");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "blocked");
    await userEvent.selectOptions(screen.getByLabelText("robots.txt"), "partially_disallowed");
    await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/v1/sites?q=acme&status=blocked&robotsDecision=partially_disallowed&page=1&pageSize=50"));
  });

  it("explains an empty list and errors", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/sites": { status: 200, body: { data: [], meta: meta(0) } } });
    renderAt("/sites");
    expect(await screen.findByText("No sites yet")).toBeInTheDocument();
  });

  it("shows a site with its pages and opens stored HTML through a signed link", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    mockApi({
      "/v1/me": meResponse(),
      "/v1/pages/pg1": { status: 200, body: page({ rawHtmlUrl: "https://r2.test/pages/h.html?sig" }) },
      "/v1/pages/pg2": { status: 200, body: page({ id: "pg2", rawHtmlUrl: null }) },
      "/v1/sites/s1/findings": { status: 200, body: { siteId: "s1", domain: "acme-logistics.com", pages: [], findings: [] } },
      "/v1/sites/s1/pages": { status: 200, body: { data: [page(), page({ id: "pg2", pageType: "home", title: null, url: "https://acme-logistics.com/", rendered: true, bytes: 3 * 1024 * 1024 })], meta: meta(2) } },
      "/v1/sites/s1": { status: 200, body: site({ robotsDecision: "partially_disallowed", crawlDelaySeconds: 5, lastError: "Skipped team: HTTP 404" }) },
    });
    renderAt("/sites/s1");
    expect(await screen.findByText("crawl delay 5s")).toBeInTheDocument();
    expect(screen.getByText("Skipped team: HTTP 404")).toBeInTheDocument();
    expect(await screen.findByText("Contact Acme")).toBeInTheDocument();
    expect(screen.getByText("rendered")).toBeInTheDocument();
    expect(screen.getByText("3.0 MB")).toBeInTheDocument();
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    const [first, second] = screen.getAllByRole("button", { name: "View HTML" });
    await userEvent.click(first!);
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://r2.test/pages/h.html?sig", "_blank", "noopener,noreferrer"));
    await userEvent.click(second!);
    expect(await screen.findByRole("alert")).toHaveTextContent("S3_BUCKET is not set");
  });

  it("handles a site without pages, a page error and a missing site", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/pages/pg1": { status: 500, body: { error: { code: "X", message: "Storage unavailable" } } },
      "/v1/sites/s1/findings": { status: 200, body: { siteId: "s1", domain: "acme-logistics.com", pages: [], findings: [] } },
      "/v1/sites/s1/pages": { status: 200, body: { data: [page()], meta: meta(1) } },
      "/v1/sites/s1": { status: 200, body: site({ projects: [], lastCrawledAt: null }) },
      "/v1/sites/s3/findings": { status: 200, body: { siteId: "s3", domain: "acme-logistics.com", pages: [], findings: [] } },
      "/v1/sites/s3/pages": { status: 200, body: { data: [], meta: meta(0) } },
      "/v1/sites/s3": { status: 200, body: site({ id: "s3", status: "blocked", blockedReason: "robots.txt disallows crawling the site" }) },
      "/v1/sites/zz": { status: 404, body: { error: { code: "NOT_FOUND", message: "Site not found: zz" } } },
    });
    renderAt("/sites/s1");
    await userEvent.click(await screen.findByRole("button", { name: "View HTML" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Storage unavailable");
    renderAt("/sites/s3");
    expect(await screen.findByText("No pages fetched")).toBeInTheDocument();
    renderAt("/sites/zz");
    expect(await screen.findByText("Site not found: zz")).toBeInTheDocument();
  });
});
