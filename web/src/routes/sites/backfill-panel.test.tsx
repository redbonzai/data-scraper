import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";

const plan = (o: Record<string, unknown> = {}) => ({ sites: 12, crawl: 7, read: 3, upToDate: 1, inProgress: 0, blocked: 1, storageEnabled: true, ...o });
const empty = { data: [], meta: { total: 0, page: 1, pageSize: 50, totalPages: 0 } };

describe("backfill", () => {
  it("previews, runs and reports a backfill from the Sites page", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/backfill": { status: 202, body: { ...plan(), queuedCrawls: 7, queuedReads: 3 } },
      "/v1/backfill": { status: 200, body: plan() },
      "/v1/sites": { status: 200, body: empty },
    });
    renderAt("/sites");
    await userEvent.click(await screen.findByRole("button", { name: "Backfill" }));
    expect(await screen.findByText("To crawl")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start backfill (10 sites)" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Queued 7 sites to crawl and 3 sites to read.");
    expect(calls.some((c) => c.init?.method === "POST" && c.url === "/api/v1/backfill")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Backfill" })).toBeInTheDocument();
  });

  it("blocks re-crawls while storage is off and says when nothing needs doing", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/backfill": { status: 200, body: plan({ storageEnabled: false }) }, "/v1/sites": { status: 200, body: empty } });
    const first = renderAt("/sites");
    await userEvent.click(await screen.findByRole("button", { name: "Backfill" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Object storage is off");
    expect(screen.getByRole("button", { name: /Start backfill/ })).toBeDisabled();
    first.unmount();

    mockApi({ "/v1/me": meResponse(), "/v1/backfill": { status: 200, body: plan({ crawl: 0, read: 0, upToDate: 12 }) }, "/v1/sites": { status: 200, body: empty } });
    renderAt("/sites");
    await userEvent.click(await screen.findByRole("button", { name: "Backfill" }));
    expect(await screen.findByRole("button", { name: "Nothing to backfill" })).toBeDisabled();
  });

  it("shows API errors and lets you cancel", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "POST /v1/backfill": { status: 409, body: { error: { code: "CONFLICT", message: "Object storage is off, so re-crawled pages would not be stored" } } },
      "/v1/backfill": { status: 200, body: plan({ crawl: 1, read: 0 }) },
      "/v1/sites": { status: 200, body: empty },
    });
    renderAt("/sites");
    await userEvent.click(await screen.findByRole("button", { name: "Backfill" }));
    await userEvent.click(await screen.findByRole("button", { name: "Start backfill (1 site)" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Object storage is off"));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("To crawl")).not.toBeInTheDocument();
  });
});
