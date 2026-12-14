import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";

const entry = { id: "x1", kind: "email", value: "jane@acme.com", reason: "Asked to be removed", createdBy: "ops@warehousejobs.com", createdAt: "2026-12-14T10:00:00Z" };
const meta = (total: number) => ({ total, page: 1, pageSize: 50, totalPages: 1 });

describe("suppressions", () => {
  it("lists, filters and adds entries, and shows API errors", async () => {
    let posts = 0;
    const { calls } = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/suppressions": () =>
        ++posts === 1
          ? { status: 201, body: { ...entry, id: "x2", kind: "domain", value: "spam.com" } }
          : { status: 409, body: { error: { code: "CONFLICT", message: "spam.com is already suppressed" } } },
      "/v1/suppressions": { status: 200, body: { data: [entry], meta: meta(1) } },
    });
    renderAt("/settings/suppressions");
    expect(await screen.findByText("jane@acme.com")).toBeInTheDocument();
    expect(screen.getByText(/by ops@warehousejobs.com/)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Filter kind"), "domain");
    await userEvent.type(screen.getByLabelText("Search suppressions"), "spam");
    await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/v1/suppressions?kind=domain&q=spam&page=1&pageSize=50"));

    await userEvent.selectOptions(screen.getByLabelText("Kind"), "domain");
    await userEvent.type(screen.getByLabelText("Value"), "spam.com");
    await userEvent.type(screen.getByLabelText("Reason"), "Spam trap");
    await userEvent.click(screen.getByRole("button", { name: "Suppress" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added spam.com.");
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ kind: "domain", value: "spam.com", reason: "Spam trap" });

    await userEvent.type(screen.getByLabelText("Value"), "spam.com");
    await userEvent.type(screen.getByLabelText("Reason"), "again");
    await userEvent.click(screen.getByRole("button", { name: "Suppress" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("spam.com is already suppressed");
  });

  it("explains an empty list and shows the tab", async () => {
    mockApi({ "/v1/me": meResponse(), "/v1/suppressions": { status: 200, body: { data: [], meta: meta(0) } } });
    renderAt("/settings/suppressions");
    expect(await screen.findByText("Nobody suppressed yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Suppressions" })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Kind"), "phone");
    expect(screen.getByLabelText("Value")).toHaveAttribute("placeholder", "(713) 555-0100");
  });
});
