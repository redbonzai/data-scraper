import { HostScheduler, isNonPublicIp, PoliteFetchService, type FetchTransport } from "@core/fetch";
import { makeProvidersConfig } from "@test/helpers/providers-config";

describe("isNonPublicIp", () => {
  it.each([
    "10.0.0.1",
    "127.0.0.1",
    "172.16.5.5",
    "192.168.1.1",
    "169.254.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "198.18.0.1",
    "192.0.0.5",
    "::1",
    "::",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "not-an-ip",
  ])("%s is not public", (ip) => expect(isNonPublicIp(ip)).toBe(true));
  it.each(["8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"])("%s is public", (ip) =>
    expect(isNonPublicIp(ip)).toBe(false),
  );
});

describe("HostScheduler", () => {
  it("serializes per host and spaces request starts by the delay", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const s = new HostScheduler(
      1,
      () => clock,
      async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    );
    const order: string[] = [];
    await Promise.all([
      s.run("a.com", 1000, async () => order.push("a1")),
      s.run("a.com", 1000, async () => order.push("a2")),
      s.run("b.com", 1000, async () => order.push("b1")),
    ]);
    expect(order).toEqual(["a1", "b1", "a2"]);
    expect(sleeps).toEqual([1000]);
  });

  it("releases the slot when a task throws", async () => {
    const s = new HostScheduler(
      1,
      () => 0,
      async () => undefined,
    );
    await expect(s.run("a.com", 0, async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(s.run("a.com", 0, async () => "ok")).resolves.toBe("ok");
  });
});

type Route = { status: number; body?: string; headers?: Record<string, string> } | Error;

function transport(
  routes: Record<string, Route>,
  addrs: Record<string, string[]> = {},
): FetchTransport & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    now: () => 0,
    lookup: async (host) => {
      if (addrs[host]?.length === 0) return [];
      if (host === "nxdomain.test") throw new Error("ENOTFOUND");
      return (addrs[host] ?? ["93.184.216.34"]).map((address) => ({ address }));
    },
    fetch: async (url, init) => {
      calls.push(url);
      expect((init.headers as Record<string, string>)["user-agent"]).toContain("LeadEngineBot");
      const r = routes[url] ?? { status: 404 };
      if (r instanceof Error) throw r;
      return new Response(r.status === 204 ? null : (r.body ?? ""), {
        status: r.status,
        headers: r.headers ?? {},
      });
    },
  };
}

function service(t: FetchTransport) {
  const providers = makeProvidersConfig((c) => {
    c.crawler.min_delay_ms = 500;
    c.crawler.max_response_bytes = 20_000;
  });
  return new PoliteFetchService(
    providers,
    t,
    new HostScheduler(
      1,
      () => 0,
      async () => undefined,
    ),
  );
}

describe("PoliteFetchService", () => {
  it("fetches an allowed page with our user agent", async () => {
    const t = transport({
      "https://acme.com/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /private" },
      "https://acme.com/contact": {
        status: 200,
        body: "<h1>Call us</h1>",
        headers: { "content-type": "text/html" },
      },
    });
    const out = await service(t).get("https://acme.com/contact");
    expect(out).toMatchObject({
      kind: "ok",
      status: 200,
      body: "<h1>Call us</h1>",
      contentType: "text/html",
      finalUrl: "https://acme.com/contact",
    });
  });

  it("never fetches a path robots.txt disallows, and caches robots.txt", async () => {
    const t = transport({
      "https://acme.com/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /private" },
    });
    const svc = service(t);
    expect(await svc.get("https://acme.com/private/x")).toEqual({
      kind: "blocked_robots",
      url: "https://acme.com/private/x",
    });
    expect(await svc.isAllowed("https://acme.com/private/y")).toBe(false);
    expect(await svc.isAllowed("https://acme.com/about")).toBe(true);
    expect(t.calls).toEqual(["https://acme.com/robots.txt"]);
  });

  it("honors a disallow aimed at LeadEngineBot specifically", async () => {
    const t = transport({
      "https://x.com/robots.txt": { status: 200, body: "User-agent: LeadEngineBot\nDisallow: /" },
    });
    expect((await service(t).get("https://x.com/")).kind).toBe("blocked_robots");
  });

  it("treats robots 4xx as allow and 5xx/network errors as full disallow (RFC 9309)", async () => {
    const t = transport({
      "https://a.com/robots.txt": { status: 404 },
      "https://a.com/": { status: 200, body: "ok" },
      "https://b.com/robots.txt": { status: 503 },
      "https://c.com/robots.txt": new Error("ECONNRESET"),
    });
    const svc = service(t);
    expect((await svc.get("https://a.com/")).kind).toBe("ok");
    expect((await svc.get("https://b.com/")).kind).toBe("blocked_robots");
    expect((await svc.get("https://c.com/")).kind).toBe("blocked_robots");
    expect(await svc.isAllowed("ftp://c.com/")).toBe(false);
  });

  it("refuses private, local and unresolvable hosts (SSRF)", async () => {
    const t = transport({}, { "internal.acme.com": ["10.1.2.3"], "empty.test": [] });
    const svc = service(t);
    expect(await svc.get("http://internal.acme.com/")).toMatchObject({
      kind: "blocked_unsafe",
      reason: "non-public address 10.1.2.3",
    });
    expect(await svc.get("http://localhost:3000/")).toMatchObject({
      kind: "blocked_unsafe",
      reason: "local host name",
    });
    expect(await svc.get("http://nxdomain.test/")).toMatchObject({
      kind: "blocked_unsafe",
      reason: "host does not resolve",
    });
    expect(await svc.get("http://empty.test/")).toMatchObject({
      kind: "blocked_unsafe",
      reason: "host does not resolve",
    });
    expect(await svc.get("file:///etc/passwd")).toMatchObject({ kind: "blocked_unsafe" });
    expect(t.calls).toEqual([]);
  });

  it("follows redirects re-checking each hop, and stops at a redirect into a private host", async () => {
    const t = transport(
      {
        "https://a.com/robots.txt": { status: 404 },
        "https://a.com/old": { status: 301, headers: { location: "/new" } },
        "https://a.com/new": { status: 200, body: "moved" },
        "https://a.com/evil": { status: 302, headers: { location: "http://intranet.a.com/" } },
        "https://a.com/nolocation": { status: 302 },
      },
      { "intranet.a.com": ["192.168.0.10"] },
    );
    const svc = service(t);
    expect(await svc.get("https://a.com/old")).toMatchObject({
      kind: "ok",
      finalUrl: "https://a.com/new",
      url: "https://a.com/old",
    });
    expect(await svc.get("https://a.com/evil")).toMatchObject({ kind: "blocked_unsafe" });
    expect(await svc.get("https://a.com/nolocation")).toEqual({
      kind: "http_error",
      url: "https://a.com/nolocation",
      status: 302,
    });
  });

  it("gives up after too many redirects", async () => {
    const routes: Record<string, Route> = { "https://loop.com/robots.txt": { status: 404 } };
    for (let i = 0; i < 10; i++)
      routes[`https://loop.com/${i}`] = { status: 302, headers: { location: `/${i + 1}` } };
    expect(await service(transport(routes)).get("https://loop.com/0")).toEqual({
      kind: "network_error",
      url: "https://loop.com/6",
      message: "too many redirects",
    });
  });

  it("reports HTTP errors, network errors and oversized responses", async () => {
    const t = transport({
      "https://a.com/robots.txt": { status: 404 },
      "https://a.com/gone": { status: 410 },
      "https://a.com/reset": new Error("ECONNRESET"),
      "https://a.com/big": { status: 200, headers: { "content-length": "999999" }, body: "x" },
      "https://a.com/stream": { status: 200, body: "y".repeat(30_000) },
      "https://a.com/empty": { status: 204 },
    });
    const svc = service(t);
    expect(await svc.get("https://a.com/gone")).toEqual({
      kind: "http_error",
      url: "https://a.com/gone",
      status: 410,
    });
    expect(await svc.get("https://a.com/reset")).toEqual({
      kind: "network_error",
      url: "https://a.com/reset",
      message: "ECONNRESET",
    });
    expect(await svc.get("https://a.com/big")).toEqual({
      kind: "too_large",
      url: "https://a.com/big",
      bytes: 999999,
    });
    expect(await svc.get("https://a.com/stream")).toMatchObject({ kind: "too_large" });
    expect(await svc.get("https://a.com/empty")).toMatchObject({ kind: "ok", body: "", bytes: 0 });
  });

  it("uses Crawl-delay when it is longer than the configured minimum", async () => {
    const scheduler = new HostScheduler(
      1,
      () => 0,
      async () => undefined,
    );
    const run = jest.spyOn(scheduler, "run");
    const t = transport({
      "https://slow.com/robots.txt": { status: 200, body: "User-agent: *\nCrawl-delay: 7" },
      "https://slow.com/": { status: 200, body: "ok" },
    });
    await new PoliteFetchService(makeProvidersConfig(), t, scheduler).get("https://slow.com/");
    expect(run.mock.calls.at(-1)?.[1]).toBe(7000);
  });

  it("works with the default scheduler", async () => {
    const t = transport({
      "https://d.com/robots.txt": { status: 404 },
      "https://d.com/": { status: 200, body: "ok" },
    });
    const svc = new PoliteFetchService(
      makeProvidersConfig((c) => (c.crawler.min_delay_ms = 500)),
      t,
    );
    expect((await svc.get("https://d.com/")).kind).toBe("ok");
  });
});

describe("PoliteFetchService.robotsStatus", () => {
  it("summarizes robots.txt for the home page and probe paths", async () => {
    const s = service(
      transport({
        "https://ok.com/robots.txt": {
          status: 200,
          body: "User-agent: *\nDisallow: /contact\nCrawl-delay: 3",
        },
        "https://all.com/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /" },
        "https://none.com/robots.txt": { status: 404 },
        "https://fine.com/robots.txt": { status: 200, body: "User-agent: *\nAllow: /" },
        "https://down.com/robots.txt": { status: 503 },
        "https://gone.com/robots.txt": new Error("ECONNREFUSED"),
      }),
    );
    expect(await s.robotsStatus("https://ok.com/", ["/about", "/contact"])).toEqual({
      decision: "partially_disallowed",
      crawlDelaySeconds: 3,
      failure: null,
    });
    expect(await s.robotsStatus("https://ok.com/", ["/about"])).toEqual({
      decision: "allowed",
      crawlDelaySeconds: 3,
      failure: null,
    });
    expect(await s.robotsStatus("https://all.com/")).toMatchObject({ decision: "disallowed" });
    expect(await s.robotsStatus("https://none.com/")).toEqual({
      decision: "allowed",
      crawlDelaySeconds: null,
      failure: null,
    });
    expect(await s.robotsStatus("https://fine.com/")).toEqual({
      decision: "allowed",
      crawlDelaySeconds: null,
      failure: null,
    });
    expect(await s.robotsStatus("https://down.com/")).toEqual({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: "server_error",
    });
    expect(await s.robotsStatus("https://gone.com/")).toEqual({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: "network",
    });
    expect(await s.robotsStatus("ftp://x.com/")).toMatchObject({ failure: "invalid_url" });
    expect(await s.robotsStatus("https://nxdomain.test/")).toMatchObject({ failure: "dns" });
  });

  it("refuses non-public hosts", async () => {
    const s = service(transport({}, { "intranet.com": ["10.0.0.5"] }));
    expect(await s.robotsStatus("https://intranet.com/")).toMatchObject({
      decision: "unknown",
      failure: "unsafe",
    });
  });

  it("follows robots.txt redirects, re-checking each host, and caches all but network failures", async () => {
    const t = transport(
      {
        "https://r.com/robots.txt": { status: 301, headers: { location: "https://www.r.com/robots.txt" } },
        "https://www.r.com/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /" },
        "https://loop.com/robots.txt": { status: 302, headers: { location: "/robots.txt" } },
        "https://nolocation.com/robots.txt": { status: 301 },
        "https://evil.com/robots.txt": {
          status: 301,
          headers: { location: "https://internal.com/robots.txt" },
        },
        "https://flaky.com/robots.txt": new Error("reset"),
      },
      { "internal.com": ["192.168.0.2"] },
    );
    const s = service(t);
    expect((await s.robotsStatus("https://r.com/")).decision).toBe("disallowed");
    await s.robotsStatus("https://r.com/");
    expect(t.calls.filter((c) => c.endsWith("r.com/robots.txt"))).toHaveLength(2); // cached after the first lookup
    expect((await s.robotsStatus("https://loop.com/")).failure).toBe("network");
    expect(t.calls.filter((c) => c === "https://loop.com/robots.txt")).toHaveLength(6);
    expect((await s.robotsStatus("https://nolocation.com/")).decision).toBe("allowed");
    expect((await s.robotsStatus("https://evil.com/")).decision).toBe("unknown");
    await s.robotsStatus("https://flaky.com/");
    await s.robotsStatus("https://flaky.com/");
    expect(t.calls.filter((c) => c === "https://flaky.com/robots.txt")).toHaveLength(2);
  });
});
