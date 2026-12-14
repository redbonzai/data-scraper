import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import { profile } from "@/test/fixtures";

const PROJECT = { id: "p", slug: "warehousejobs", name: "WarehouseJobs.com", connector: "warehousejobs", enabled: true, configVersion: 1, configHash: "h", segments: ["smb_employer", "staffing_agency"], regions: [], loadedAt: "x" };
const LISTS = [
  { name: "us_top_100", count: 100 },
  { name: "us_top_5", count: 5 },
];

describe("search profile form", () => {
  it("creates a profile from a location list with a live cost estimate", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/projects/warehousejobs/search-profiles": { status: 201, body: profile({ source: "ui" }) },
      "/v1/projects/warehousejobs/search-profiles": { status: 200, body: [] },
      "/v1/projects/warehousejobs": { status: 200, body: PROJECT },
      "/v1/projects": { status: 200, body: [PROJECT] },
      "/v1/config/location-lists": { status: 200, body: LISTS },
      "/v1/search-runs": { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 20, totalPages: 0 } } },
    });
    const { router } = renderAt("/searches/profiles/new?project=warehousejobs");
    const name = await screen.findByLabelText("Name");
    await userEvent.type(name, "Houston forklifts");
    await userEvent.type(screen.getByLabelText(/Search queries/), "forklift jobs\nwarehouse hiring");
    expect(screen.getByLabelText("Locations")).toHaveValue("us_top_5");
    expect(screen.getByRole("status")).toHaveTextContent("One run = 10 searches, up to 10 credits.");
    await userEvent.selectOptions(screen.getByLabelText("Locations"), "us_top_100");
    await userEvent.clear(screen.getByLabelText(/Results per search/));
    await userEvent.type(screen.getByLabelText(/Results per search/), "20");
    expect(screen.getByRole("status")).toHaveTextContent("One run = 200 searches, up to 400 credits.");
    await userEvent.click(screen.getByLabelText("staffing agency"));
    await userEvent.type(screen.getByLabelText(/Skip these domains/), "indeed.com, example.com");
    await userEvent.type(screen.getByLabelText(/Schedule/), "0 3 * * *");
    await userEvent.click(screen.getByRole("button", { name: "Create profile" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/searches"));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({
      name: "Houston forklifts",
      queries: ["forklift jobs", "warehouse hiring"],
      locationList: "us_top_100",
      excludeDomains: ["indeed.com", "example.com"],
      segments: ["staffing_agency"],
      maxResultsPerQuery: 20,
      freshnessDays: 7,
      schedule: "0 3 * * *",
      active: true,
    });
  });

  it("edits an app profile with custom locations and shows validation issues", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "PATCH /v1/search-profiles/sp9": {
        status: 422,
        body: { error: { code: "VALIDATION_FAILED", message: "Invalid search profile", details: { issues: ['schedule: "bad" is not a 5-field cron expression'] } } },
      },
      "/v1/search-profiles/sp9": {
        status: 200,
        body: profile({ id: "sp9", source: "ui", name: "Mine", locations: ["Austin, Texas, United States"], locationSource: "explicit", segments: ["smb_employer"], schedule: "bad", freshnessDays: 0, active: false }),
      },
      "/v1/projects/warehousejobs": { status: 200, body: PROJECT },
      "/v1/config/location-lists": { status: 200, body: LISTS },
    });
    renderAt("/searches/profiles/sp9");
    expect(await screen.findByLabelText("Custom locations")).toHaveValue("Austin, Texas, United States");
    expect(screen.getByLabelText("smb employer")).toBeChecked();
    await userEvent.click(screen.getByLabelText("smb employer"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("is not a 5-field cron expression");
    const body = JSON.parse(String(calls.find((c) => c.init?.method === "PATCH")!.init?.body));
    expect(body).toMatchObject({ locations: ["Austin, Texas, United States"], locationList: null, segments: [], active: false, freshnessDays: 0 });
  });

  it("sends YAML profiles to the file and reports load errors", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/search-profiles/sp1": { status: 200, body: profile() },
      "/v1/search-profiles/gone": { status: 404, body: { error: { code: "NOT_FOUND", message: "SearchProfile not found: gone" } } },
      "/v1/projects/warehousejobs": { status: 200, body: PROJECT },
      "/v1/config/location-lists": { status: 200, body: LISTS },
    });
    renderAt("/searches/profiles/sp1");
    expect(await screen.findByText(/comes from/)).toHaveTextContent("config/projects/warehousejobs.yaml");
    renderAt("/searches/profiles/gone");
    expect(await screen.findByText("SearchProfile not found: gone")).toBeInTheDocument();
  });

  it("shows a generic save error", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "POST /v1/projects/warehousejobs/search-profiles": { status: 409, body: { error: { code: "CONFLICT", message: "A search profile named \"X\" already exists" } } },
      "/v1/projects/warehousejobs": { status: 200, body: PROJECT },
      "/v1/config/location-lists": { status: 200, body: [] },
    });
    renderAt("/searches/profiles/new?project=warehousejobs");
    await userEvent.type(await screen.findByLabelText("Name"), "X");
    await userEvent.type(screen.getByLabelText(/Search queries/), "q");
    expect(screen.getByLabelText("Locations")).toHaveValue("__custom__");
    await userEvent.click(screen.getByRole("button", { name: "Create profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  });
});
