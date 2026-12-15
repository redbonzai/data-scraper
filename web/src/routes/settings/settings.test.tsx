import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt, SUPER_ADMIN } from "@/test/render";

const PROJECT = {
  id: "p1",
  slug: "warehousejobs",
  name: "WarehouseJobs.com",
  connector: "warehousejobs",
  enabled: true,
  configVersion: 2,
  configHash: "h",
  segments: ["smb_employer", "staffing_agency"],
  regions: [
    { code: "US", enabled: true, personalData: "full" },
    { code: "EU", enabled: true, personalData: "generic_inboxes_only" },
    { code: "LATAM", enabled: false, personalData: "full" },
  ],
  loadedAt: "2026-12-11T10:00:00Z",
};
const meta = (total: number) => ({ total, page: 1, pageSize: 25, totalPages: 1 });
const rule = (o: Record<string, unknown>) => ({
  id: "r1",
  kind: "domain",
  value: "warehousejobs.com",
  superAdmin: false,
  active: true,
  note: null,
  source: "config",
  createdBy: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...o,
});

describe("settings", () => {
  it("sends /settings to projects and hides super-admin tabs from admins", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/projects": { status: 200, body: [PROJECT] } });
    const { router } = renderAt("/settings");
    expect(await screen.findByRole("link", { name: "WarehouseJobs.com" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/projects");
    const tabs = screen.getByRole("navigation", { name: "Settings" });
    expect(within(tabs).queryByText("Access")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reload/ })).not.toBeInTheDocument();
    expect(screen.getByText("smb_employer, staffing_agency")).toBeInTheDocument();
  });

  it("redirects admins away from super-admin pages", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/projects": { status: 200, body: [] } });
    const { router } = renderAt("/settings/access");
    expect(await screen.findByText("No projects loaded")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/projects");
  });

  it("lets super admins reload projects and shows rejected files", async () => {
    mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/projects/reload": {
        status: 200,
        body: { loaded: [{ slug: "warehousejobs", version: 3, changed: true }], rejected: [{ file: "bad.yaml", errors: ["slug: expected \"bad\""] }] },
      },
      "/v1/projects": { status: 200, body: [PROJECT] },
    });
    renderAt("/settings/projects");
    await userEvent.click(await screen.findByRole("button", { name: /Reload from files/ }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("updated to v3");
    expect(status).toHaveTextContent("bad.yaml was rejected");
    expect(status).toHaveTextContent('slug: expected "bad"');
  });

  it("shows reload errors", async () => {
    mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/projects/reload": { status: 403, body: { error: { code: "FORBIDDEN", message: "Super admin required" } } },
      "/v1/projects": { status: 200, body: [PROJECT] },
    });
    renderAt("/settings/projects");
    await userEvent.click(await screen.findByRole("button", { name: /Reload from files/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Super admin required");
  });

  it("shows a project's regions, active YAML and version diffs", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/projects/warehousejobs/config/versions": {
        status: 200,
        body: {
          data: [
            { version: 2, hash: "h2", loadedAt: "2026-12-11T10:00:00Z", yaml: "", diff: "--- a\n+++ b\n-min_score: 0.6\n+min_score: 0.5" },
            { version: 1, hash: "h1", loadedAt: "2026-12-10T10:00:00Z", yaml: "", diff: null },
          ],
          meta: meta(2),
        },
      },
      "/v1/projects/warehousejobs/config": { status: 200, body: { version: 2, hash: "h2", loadedAt: "x", yaml: "slug: warehousejobs\n", diff: null } },
      "/v1/projects/warehousejobs": { status: 200, body: PROJECT },
    });
    renderAt("/settings/projects/warehousejobs");
    expect(await screen.findByLabelText("Active YAML")).toHaveTextContent("slug: warehousejobs");
    expect(screen.getByText("EU · company data only")).toBeInTheDocument();
    expect(screen.getByText("LATAM · off")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /v2/ }));
    expect(screen.getByText("+min_score: 0.5")).toHaveClass("text-green-700");
    expect(screen.getByText("-min_score: 0.6")).toHaveClass("text-red-700");
    await userEvent.click(screen.getByRole("button", { name: /v1/ }));
    expect(screen.getByText(/First version/)).toBeInTheDocument();
  });

  it("shows a missing project as an error", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/projects/nope": { status: 404, body: { error: { code: "NOT_FOUND", message: "Project nope not found" } } } });
    renderAt("/settings/projects/nope");
    expect(await screen.findByRole("alert")).toHaveTextContent("Project nope not found");
  });

  it("lists providers with key status but never key values", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/config/providers": {
        status: 200,
        body: [
          { category: "search", name: "serper", enabled: true, default: true, keyConfigured: false },
          { category: "llm", name: "anthropic", enabled: true, default: true, keyConfigured: true },
          { category: "email_finder", name: "hunter", enabled: false, default: false, keyConfigured: false },
        ],
      },
      "/v1/enrichment/usage": { status: 200, body: { provider: "apollo", enabled: true, configured: true, usingFake: false, creditsPerMonth: 2000, usedThisMonth: 1900, remaining: 100, monthStart: "2026-12-01T00:00:00Z", byRun: [{ runId: "8f2c1a9e-0000-4000-8000-000000000001", credits: 40 }] } },
    });
    renderAt("/settings/providers");
    expect(await screen.findByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("Set")).toBeInTheDocument();
    expect(screen.getByText("Not needed")).toBeInTheDocument();
    expect(screen.getByText("email finder")).toBeInTheDocument();
    const credits = await screen.findByRole("region", { name: "Apollo credits" }).catch(() => screen.getByLabelText("Apollo credits"));
    expect(within(credits).getByText("1,900")).toBeInTheDocument();
    expect(within(credits).getByText(/of 2,000 used this month · 100 left/)).toBeInTheDocument();
    expect(within(credits).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "95");
    expect(within(credits).getByText("8f2c1a9e")).toBeInTheDocument();
  });

  it("explains when Apollo is fake, unconfigured or unreachable", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/config/providers": { status: 200, body: [] },
      "/v1/enrichment/usage": { status: 200, body: { provider: "apollo", enabled: false, configured: false, usingFake: true, creditsPerMonth: 0, usedThisMonth: 0, remaining: 0, monthStart: "2026-12-01T00:00:00Z", byRun: [] } },
    });
    const first = renderAt("/settings/providers");
    expect(await screen.findByText(/Fake Apollo/)).toBeInTheDocument();
    expect(screen.getByText(/Apollo is not set up/)).toBeInTheDocument();
    first.unmount();
    mockApi({ "/v1/me": meResponse(), "/v1/config/providers": { status: 200, body: [] }, "/v1/enrichment/usage": { status: 500, body: { error: { code: "INTERNAL", message: "usage broke" } } } });
    renderAt("/settings/providers");
    expect(await screen.findByText("usage broke")).toBeInTheDocument();
  });
});

describe("access settings (super admin)", () => {
  function setup(rules: unknown[]) {
    return mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/access-rules": (_u, init) => ({ status: 201, body: rule({ id: "new", ...(JSON.parse(String(init?.body)) as object), source: "ui" }) }),
      "PATCH /v1/access-rules/": { status: 200, body: rule({}) },
      "DELETE /v1/access-rules/": { status: 204 },
      "/v1/access-rules": { status: 200, body: rules },
      "/v1/admin-users": {
        status: 200,
        body: { data: [{ ...SUPER_ADMIN, lastSignInAt: null }, { ...SUPER_ADMIN, id: "u2", email: "x@warehousejobs.com", name: "X", superAdmin: false }], meta: { total: 60, page: 1, pageSize: 25, totalPages: 3 } },
      },
    });
  }

  it("lists rules by source and admins who signed in", async () => {
    setup([rule({}), rule({ id: "r2", kind: "email", value: "owner@example.org", superAdmin: true, source: "env" }), rule({ id: "r3", kind: "email", value: "p@x.io", active: false, source: "ui", note: "partner" })]);
    renderAt("/settings/access");
    expect(await screen.findByText("*@warehousejobs.com")).toBeInTheDocument();
    expect(screen.getByText("providers.yaml")).toBeInTheDocument();
    expect(screen.getByText("environment")).toBeInTheDocument();
    expect(screen.getByText("added here")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
    expect(await screen.findByText("Page 1 of 3 · 60 total")).toBeInTheDocument();
    expect(screen.getByText("X")).toBeInTheDocument();
  });

  it("adds an email rule as super admin with a note", async () => {
    const { calls } = setup([rule({})]);
    renderAt("/settings/access");
    const form = await screen.findByRole("form", { name: "Add access rule" });
    await userEvent.type(within(form).getByLabelText("Email address"), "new@partner.io");
    await userEvent.type(within(form).getByLabelText(/Note/), "agency");
    await userEvent.click(within(form).getByLabelText("Super admin"));
    await userEvent.click(within(form).getByRole("button", { name: "Add rule" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ kind: "email", value: "new@partner.io", superAdmin: true, note: "agency" });
    await waitFor(() => expect(within(form).getByLabelText("Email address")).toHaveValue(""));
  });

  it("adds a domain rule without super admin", async () => {
    const { calls } = setup([rule({})]);
    renderAt("/settings/access");
    const form = await screen.findByRole("form", { name: "Add access rule" });
    await userEvent.selectOptions(within(form).getByLabelText("Type"), "domain");
    expect(within(form).queryByLabelText("Super admin")).not.toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText("Domain"), "agency.com");
    await userEvent.click(within(form).getByRole("button", { name: "Add rule" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    expect(JSON.parse(String(calls.find((c) => c.init?.method === "POST")!.init?.body))).toEqual({ kind: "domain", value: "agency.com", superAdmin: false });
  });

  it("shows validation errors from the API", async () => {
    mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/access-rules": { status: 409, body: { error: { code: "CONFLICT", message: "A rule for a@b.co already exists" } } },
      "/v1/access-rules": { status: 200, body: [] },
      "/v1/admin-users": { status: 200, body: { data: [], meta: meta(0) } },
    });
    renderAt("/settings/access");
    expect(await screen.findByText("No access rules")).toBeInTheDocument();
    expect(await screen.findByText("Nobody has signed in yet")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Add access rule" });
    await userEvent.type(within(form).getByLabelText("Email address"), "a@b.co");
    await userEvent.click(within(form).getByRole("button", { name: "Add rule" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("already exists");
  });

  it("toggles, promotes and deletes rules with confirmation", async () => {
    const { calls } = setup([rule({ id: "r3", kind: "email", value: "p@x.io", source: "ui" })]);
    renderAt("/settings/access");
    await userEvent.click(await screen.findByRole("button", { name: "Disable" }));
    await userEvent.click(screen.getByRole("button", { name: "Make super admin" }));
    await waitFor(() => expect(calls.filter((c) => c.init?.method === "PATCH")).toHaveLength(2));
    const patches = calls.filter((c) => c.init?.method === "PATCH").map((c) => [c.url, JSON.parse(String(c.init?.body))]);
    expect(patches).toEqual([
      ["/api/v1/access-rules/r3", { active: false }],
      ["/api/v1/access-rules/r3", { superAdmin: true }],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "DELETE" && c.url === "/api/v1/access-rules/r3")).toBe(true));
  });

  it("explains a refused change, such as removing the last super admin", async () => {
    mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "PATCH /v1/access-rules/": { status: 409, body: { error: { code: "CONFLICT", message: "At least one super admin must remain" } } },
      "/v1/access-rules": { status: 200, body: [rule({ kind: "email", value: "owner@example.org", superAdmin: true, source: "env" })] },
      "/v1/admin-users": { status: 200, body: { data: [], meta: meta(0) } },
    });
    renderAt("/settings/access");
    await userEvent.click(await screen.findByRole("button", { name: "Make admin" }));
    expect(await screen.findByText("At least one super admin must remain")).toBeInTheDocument();
  });
});

describe("audit log (super admin)", () => {
  it("lists entries and filters by action and actor", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(SUPER_ADMIN),
      "/v1/audit-log": (url) =>
        url.includes("actor=")
          ? { status: 200, body: { data: [], meta: meta(0) } }
          : {
              status: 200,
              body: {
                data: [
                  { id: "a1", actor: "owner@example.org", action: "access_rule.created", entityType: "AccessRule", entityId: "r9", before: null, after: {}, createdAt: "2026-12-11T10:00:00Z" },
                  { id: "a2", actor: "system", action: "project.reload", entityType: "Project", entityId: null, before: null, after: {}, createdAt: "2026-12-11T09:00:00Z" },
                ],
                meta: meta(2),
              },
            },
    });
    renderAt("/settings/audit");
    expect(await screen.findByText("access_rule.created")).toBeInTheDocument();
    expect(screen.getByText("AccessRule · r9")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Filter by action"), "project");
    await userEvent.type(screen.getByLabelText("Filter by actor"), "nobody");
    expect(await screen.findByText("No matching entries")).toBeInTheDocument();
    expect(calls.at(-1)?.url).toContain("action=project");
    expect(calls.at(-1)?.url).toContain("actor=nobody");
  });
});
