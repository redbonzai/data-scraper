import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import { searchRun } from "@/test/fixtures";

const hit = (o: Record<string, unknown>) => ({
  id: "h1",
  runId: "r1",
  query: "forklift operator jobs",
  location: "Houston, Texas, United States",
  rank: 3,
  url: "https://acme.com/careers",
  title: "Acme | Warehouse careers",
  snippet: "Hiring forklift operators",
  domain: "acme.com",
  score: 0.8,
  decision: "accepted",
  reasons: ["+warehouse", "+forklift"],
  ...o,
});

describe("run detail", () => {
  it("shows progress, cost and accepted results, and filters by decision", async () => {
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "/v1/search-runs/r1/hits": (url) => ({
        status: 200,
        body: url.includes("decision=listing")
          ? { data: [], meta: { total: 0, page: 1, pageSize: 50, totalPages: 0 } }
          : { data: [hit({}), hit({ id: "h2", title: null, snippet: null, location: null, reasons: [] })], meta: { total: 2, page: 1, pageSize: 50, totalPages: 1 } },
      }),
      "/v1/search-runs/r1": { status: 200, body: searchRun({ error: "1 search(es) failed" }) },
    });
    renderAt("/searches/runs/r1");
    expect(await screen.findByRole("heading", { name: /Test run \(5 metros\)/ })).toBeInTheDocument();
    expect(screen.getByText("30 / 30")).toBeInTheDocument();
    expect(screen.getByText("$0.06")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("1 search(es) failed");
    expect(await screen.findByRole("link", { name: /Acme \| Warehouse careers/ })).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("+warehouse, +forklift")).toBeInTheDocument();
    expect(screen.getByText("Any location · #3")).toBeInTheDocument();
    expect(calls.at(-1)?.url).toContain("decision=accepted");
    await userEvent.click(screen.getByRole("tab", { name: "Job boards & directories" }));
    expect(await screen.findByText("No results here")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "All" }));
    await waitFor(() => expect(calls.at(-1)?.url).not.toContain("decision="));
  });

  it("shows a failed run's error and a missing run", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/search-runs/r1/hits": { status: 500, body: { error: { code: "X", message: "Hits unavailable" } } },
      "/v1/search-runs/r1": { status: 200, body: searchRun({ status: "failed", trigger: "schedule", error: "No search provider is usable", startedAt: null }) },
      "/v1/search-runs/zz": { status: 404, body: { error: { code: "NOT_FOUND", message: "SearchRun not found: zz" } } },
    });
    renderAt("/searches/runs/r1");
    expect(await screen.findByText("No search provider is usable")).toBeInTheDocument();
    expect(screen.getByText(/Scheduled run/)).toBeInTheDocument();
    expect(await screen.findByText("Hits unavailable")).toBeInTheDocument();
    renderAt("/searches/runs/zz");
    expect(await screen.findByText("SearchRun not found: zz")).toBeInTheDocument();
  });
});
