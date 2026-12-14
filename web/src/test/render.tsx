import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { routeTree } from "@/router";
import type { AdminUser } from "@/lib/types";

/** Renders the real route tree at a path with a fresh query client (no retries). */
export function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createRouter({ routeTree, context: { queryClient }, history: createMemoryHistory({ initialEntries: [path] }) });
  return { router, queryClient, ...render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>) };
}

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown };

/** Stubs global fetch by URL prefix. */
export function mockApi(routes: Record<string, Handler | { status: number; body?: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, ...(init ? { init } : {}) });
    const key = Object.keys(routes).find((k) => {
      const [method, path] = k.includes(" ") ? k.split(" ") : ["GET", k];
      return (init?.method ?? "GET") === method && url.startsWith(`/api${path}`);
    });
    const route = key ? routes[key] : { status: 404, body: { error: { code: "NOT_FOUND", message: "no mock" } } };
    const r = typeof route === "function" ? route(url, init) : route!;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

export const ADMIN: AdminUser = {
  id: "u1",
  email: "ops@warehousejobs.com",
  name: "Ops Lead",
  pictureUrl: null,
  superAdmin: false,
  lastSignInAt: "2026-12-11T10:00:00Z",
  createdAt: "2026-12-01T10:00:00Z",
};
export const SUPER_ADMIN: AdminUser = { ...ADMIN, id: "u0", email: "owner@example.org", name: null, superAdmin: true };

export const meResponse = (user: AdminUser = ADMIN) => ({
  status: 200,
  body: { user, sessionExpiresAt: "2026-12-18T10:00:00Z" },
});

export const HEALTH_OK = { status: 200, body: { status: "ok", checks: { database: "up", redis: "up", storage: "disabled" } } };
