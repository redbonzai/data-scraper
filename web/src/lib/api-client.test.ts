import { api, ApiError, isUnauthorized } from "./api-client";

describe("api client", () => {
  it("GETs JSON with query params and no CSRF header", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await api("GET", "/v1/projects", { query: { page: 2, q: undefined, active: true } })).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/projects?page=2&active=true");
    expect(init.credentials).toBe("same-origin");
    expect((init.headers as Record<string, string>)["x-requested-with"]).toBeUndefined();
  });

  it("sends JSON bodies with the CSRF header on writes and handles 204", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await api("POST", "/v1/auth/logout", { body: { a: 1 } })).toBeUndefined();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({ "x-requested-with": "lead-engine", "content-type": "application/json" });
  });

  it("maps the contract's error body to ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "CONFLICT", message: "dup", details: { id: "1" } } }), { status: 409 })));
    await expect(api("POST", "/v1/access-rules", { body: {} })).rejects.toMatchObject({ status: 409, code: "CONFLICT", message: "dup", details: { id: "1" } });
  });

  it("handles non-JSON errors, network failures and 401 detection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>bad gateway</html>", { status: 502, statusText: "Bad Gateway" })));
    await expect(api("GET", "/x")).rejects.toMatchObject({ status: 502, code: "HTTP_502", message: "Bad Gateway" });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(api("GET", "/x")).rejects.toMatchObject({ status: 0, code: "NETWORK" });
    expect(isUnauthorized(new ApiError(401, "UNAUTHORIZED", "x"))).toBe(true);
    expect(isUnauthorized(new Error("x"))).toBe(false);
  });
});
