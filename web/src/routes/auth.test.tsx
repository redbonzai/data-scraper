import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { safeReturnTo } from "@/lib/auth";
import { ADMIN, HEALTH_OK, meResponse, mockApi, renderAt, SUPER_ADMIN } from "@/test/render";

const UNAUTH = { status: 401, body: { error: { code: "UNAUTHORIZED", message: "Sign in required" } } };

describe("sign-in and session guard", () => {
  it("redirects to sign-in with the requested page when there is no session", async () => {
    mockApi({ "/v1/me": UNAUTH });
    const { router } = renderAt("/settings/providers");
    expect(await screen.findByRole("link", { name: "Sign in with Google" })).toHaveAttribute(
      "href",
      "/api/v1/auth/google/start?returnTo=%2Fsettings%2Fproviders",
    );
    expect(router.state.location.pathname).toBe("/sign-in");
  });

  it.each([
    ["not_allowed", "isn't on the access list"],
    ["unverified", "hasn't verified"],
    ["state", "expired"],
    ["google", "didn't complete"],
    ["not_configured", "isn't configured"],
    ["weird", "Sign-in failed"],
  ])("explains the %s error", async (code, text) => {
    renderAt(`/sign-in?error=${code}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
  });

  it("never sends the admin off-site after sign-in", async () => {
    renderAt("/sign-in?returnTo=%2F%2Fevil.com");
    expect(await screen.findByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2F");
    expect(safeReturnTo("/ok")).toBe("/ok");
    expect(safeReturnTo("/\\evil.com")).toBe("/");
    expect(safeReturnTo(42)).toBe("/");
  });

  it("shows other API failures instead of a sign-in loop", async () => {
    mockApi({ "/v1/me": { status: 500, body: { error: { code: "INTERNAL", message: "Database unavailable" } } } });
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("Database unavailable");
  });

  it("explains when the dev proxy can't reach the API", async () => {
    mockApi({ "/v1/me": { status: 502, body: { error: { code: "API_UNREACHABLE", message: "The admin app can't reach the Lead Engine API" } } } });
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("can't reach the Lead Engine API");
  });

  it("explains a gateway error with no body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad Gateway</html>", { status: 504, statusText: "Gateway Timeout" })));
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't responding");
  });

  it("shows the signed-in admin and signs out", async () => {
    const { calls } = mockApi({ "/v1/me": meResponse(), "/health": HEALTH_OK, "POST /v1/auth/logout": { status: 204 } });
    const { router } = renderAt("/");
    expect(await screen.findByText("Ops Lead")).toBeInTheDocument();
    expect(screen.getByText(ADMIN.email)).toBeInTheDocument();
    expect(screen.queryByText("Super admin")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Sign out/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
    const logout = calls.find((c) => c.url === "/api/v1/auth/logout");
    expect((logout?.init?.headers as Record<string, string>)["x-requested-with"]).toBe("lead-engine");
  });

  it("badges super admins and shows the email when there is no name", async () => {
    mockApi({ "/v1/me": meResponse(SUPER_ADMIN), "/health": HEALTH_OK });
    renderAt("/");
    expect(await screen.findByText("owner@example.org")).toBeInTheDocument();
    expect(screen.getByText("Super admin")).toBeInTheDocument();
  });
});
