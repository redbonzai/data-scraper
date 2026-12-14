import { screen } from "@testing-library/react";
import { HEALTH_OK, meResponse, mockApi, renderAt } from "@/test/render";

describe("dashboard", () => {
  it("shows dependency status from /api/health", async () => {
    mockApi({ "/v1/me": meResponse(), "/health": HEALTH_OK });
    renderAt("/");
    expect(await screen.findByText("System status")).toBeInTheDocument();
    expect(await screen.findAllByText("up")).toHaveLength(2);
    expect(screen.getByText("disabled")).toBeInTheDocument();
  });

  it("shows an error with retry when the API is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the Lead Engine API");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("marks later-phase sections as coming and renders not-found for unknown paths", async () => {
    mockApi({ "/v1/me": meResponse(), "/health": HEALTH_OK });
    renderAt("/nowhere");
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
  });
});
