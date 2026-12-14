import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { profile, searchRun } from "@/test/fixtures";
import { meResponse, mockApi, renderAt } from "@/test/render";

const PROJECT = { id: "p", slug: "warehousejobs", name: "WarehouseJobs.com", connector: "warehousejobs", enabled: true, configVersion: 1, configHash: "h", segments: ["smb_employer", "enterprise"], regions: [], loadedAt: "2026-12-13T00:00:00Z" };

describe("searches page", () => {
  it("lists profiles with their source, locations and schedule state, and recent runs", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/projects/warehousejobs/search-profiles": {
        status: 200,
        body: [
          profile(),
          profile({ id: "sp2", name: "Nightly", schedule: "0 3 * * *", locations: Array.from({ length: 100 }, String), locationSource: "metro_list:us_top_100", freshnessDays: 7 }),
          profile({ id: "sp3", name: "Mine", source: "ui", locations: [], locationSource: "explicit", schedule: "0 * * * *", scheduleActive: true, nextRunAt: "2026-12-14T03:00:00Z", active: false }),
        ],
      },
      "/v1/projects": { status: 200, body: [PROJECT] },
      "/v1/search-runs": { status: 200, body: { data: [searchRun(), searchRun({ id: "r2", status: "stopped_budget", trigger: "schedule", queriesSkippedFresh: 0 })], meta: { total: 2, page: 1, pageSize: 20, totalPages: 1 } } },
    });
    renderAt("/searches");
    expect(await screen.findByText("Nightly")).toBeInTheDocument();
    expect(screen.getByText("5 (us_top_5)")).toBeInTheDocument();
    expect(screen.getByText("100 (us_top_100)")).toBeInTheDocument();
    expect(screen.getByText("No location")).toBeInTheDocument();
    expect(screen.getByText("off")).toBeInTheDocument();
    expect(screen.getByText("on")).toBeInTheDocument();
    expect(screen.getByText(/skips repeats within 7d/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Edit" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Run/ })[2]).toBeDisabled();
    expect(await screen.findByText("budget reached")).toBeInTheDocument();
    expect(screen.getAllByText("30 / 30")).toHaveLength(1);
    expect(screen.getByText("(2 fresh)")).toBeInTheDocument();
    expect(screen.getByText("Scheduled")).toBeInTheDocument();
    expect(screen.getAllByText("$0.06")).toHaveLength(2);
    expect(screen.getAllByText("1m 30s")).toHaveLength(2);
  });

  it("confirms the cost before starting a run", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/search-profiles/sp1/runs": { status: 202, body: searchRun({ status: "queued" }) },
      "/v1/projects/warehousejobs/search-profiles": { status: 200, body: [profile()] },
      "/v1/projects": { status: 200, body: [PROJECT] },
      "/v1/search-runs": { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 20, totalPages: 0 } } },
    });
    renderAt("/searches");
    await userEvent.click(await screen.findByRole("button", { name: /Run/ }));
    expect(screen.getByText("30 searches, up to 60 credits")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.init?.method === "POST")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: /Run/ }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm run" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST" && c.url === "/api/v1/search-profiles/sp1/runs")).toBe(true));
    expect(screen.getByText("No runs yet")).toBeInTheDocument();
  });

  it("toggles active and shows refused actions", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "PATCH /v1/search-profiles/sp1": { status: 200, body: profile({ active: false }) },
      "POST /v1/search-profiles/sp1/runs": { status: 409, body: { error: { code: "CONFLICT", message: '"Test run (5 metros)" already has a run in progress' } } },
      "/v1/projects/warehousejobs/search-profiles": { status: 200, body: [profile()] },
      "/v1/projects": { status: 200, body: [PROJECT, { ...PROJECT, slug: "other", name: "Other" }] },
      "/v1/search-runs": { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 20, totalPages: 0 } } },
    });
    renderAt("/searches");
    await userEvent.click(await screen.findByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(JSON.parse(String(calls.find((c) => c.init?.method === "PATCH")?.init?.body))).toEqual({ active: false }));
    await userEvent.click(screen.getByRole("button", { name: /Run/ }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm run" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already has a run in progress");
    expect(within(screen.getByRole("combobox")).getAllByRole("option")).toHaveLength(2);
  });

  it("handles empty and failing states", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/projects/warehousejobs/search-profiles": { status: 200, body: [] },
      "/v1/projects": { status: 200, body: [PROJECT] },
      "/v1/search-runs": { status: 500, body: { error: { code: "INTERNAL", message: "Runs unavailable" } } },
    });
    renderAt("/searches");
    expect(await screen.findByText("No search profiles")).toBeInTheDocument();
    expect(await screen.findByText("Runs unavailable")).toBeInTheDocument();
  });

  it("explains when no project is loaded", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/projects": { status: 200, body: [] } });
    renderAt("/searches");
    expect(await screen.findByText("No projects loaded")).toBeInTheDocument();
  });
});
