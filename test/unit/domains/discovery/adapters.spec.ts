import type { ConfigService } from "@nestjs/config";
import { BraveAdapter } from "@domains/discovery/adapters/brave.adapter";
import { FakeSearchAdapter } from "@domains/discovery/adapters/fake-search.adapter";
import { requestJson, SearchProviderError, str } from "@domains/discovery/adapters/search-provider.port";
import { SearchProviderRegistry } from "@domains/discovery/adapters/search-provider.registry";
import { SerpApiAdapter } from "@domains/discovery/adapters/serpapi.adapter";
import { SerperAdapter } from "@domains/discovery/adapters/serper.adapter";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const req = { query: "warehouse jobs", location: "Houston, Texas, United States", num: 30, country: "US" };

describe("requestJson", () => {
  it("maps failures to SearchProviderError", async () => {
    await expect(
      requestJson("x", async () => Promise.reject(new Error("ECONNRESET")), "u", {}),
    ).rejects.toMatchObject({ retryable: true, message: "x: network error: ECONNRESET" });
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- non-Error rejection path
    await expect(requestJson("x", async () => Promise.reject("boom"), "u", {})).rejects.toMatchObject({
      retryable: true,
    });
    await expect(
      requestJson("x", async () => new Response("no", { status: 401 }), "u", {}),
    ).rejects.toMatchObject({ retryable: false, status: 401, message: "x: rejected the API key (HTTP 401)" });
    await expect(
      requestJson("x", async () => new Response("slow   down", { status: 429 }), "u", {}),
    ).rejects.toMatchObject({ retryable: true, message: "x: HTTP 429: slow down" });
    await expect(
      requestJson("x", async () => new Response("", { status: 400 }), "u", {}),
    ).rejects.toMatchObject({ retryable: false, message: "x: HTTP 400" });
    await expect(
      requestJson("x", async () => new Response("<html>", { status: 200 }), "u", {}),
    ).rejects.toMatchObject({ message: "x: returned invalid JSON" });
    expect(new SearchProviderError("p", "m", false).name).toBe("SearchProviderError");
    expect([str(" "), str(3), str("a")]).toEqual([null, null, "a"]);
  });
});

describe("Serper", () => {
  it("posts the query with location and maps organic results", async () => {
    const fetchFn = jest.fn(async () =>
      json({
        organic: [
          { link: "https://a.com", title: "A", snippet: "s", position: 1 },
          { link: "", title: "skip" },
          { link: "https://b.com" },
        ],
        credits: 2,
      }),
    );
    const out = await new SerperAdapter("KEY", fetchFn).search(req);
    expect(out).toEqual({
      credits: 2,
      results: [
        { rank: 1, url: "https://a.com", title: "A", snippet: "s" },
        { rank: 3, url: "https://b.com", title: null, snippet: null },
      ],
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://google.serper.dev/search");
    expect(init.headers).toMatchObject({ "x-api-key": "KEY" });
    expect(JSON.parse(init.body as string)).toEqual({
      q: "warehouse jobs",
      location: req.location,
      gl: "us",
      hl: "en",
      num: 30,
    });
  });

  it("estimates credits and omits a missing location", async () => {
    const fetchFn = jest.fn(async () => json({}));
    const signal = new AbortController().signal;
    expect(await new SerperAdapter("K", fetchFn).search({ ...req, location: null, num: 10 }, signal)).toEqual(
      { results: [], credits: 1 },
    );
    expect(
      JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).location,
    ).toBeUndefined();
    expect(new SerperAdapter("K").name).toBe("serper");
  });
});

describe("SerpApi", () => {
  it("queries the Google engine and maps organic_results", async () => {
    const fetchFn = jest.fn(async () =>
      json({
        organic_results: [
          { link: "https://a.com", title: "A", snippet: "s", position: 4 },
          { title: "no link" },
          { link: "https://c.com" },
        ],
      }),
    );
    const out = await new SerpApiAdapter("K", fetchFn).search(req, new AbortController().signal);
    expect(out.results.map((r) => [r.rank, r.url])).toEqual([
      [4, "https://a.com"],
      [3, "https://c.com"],
    ]);
    const url = new URL((fetchFn.mock.calls[0] as unknown as [string])[0]);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      engine: "google",
      q: "warehouse jobs",
      location: req.location,
      api_key: "K",
      num: "30",
    });
  });

  it("treats 'no results' as empty and other errors as failures", async () => {
    expect(
      (
        await new SerpApiAdapter("K", async () =>
          json({ error: "Google hasn't returned any results for this query." }),
        ).search({ ...req, location: null })
      ).results,
    ).toEqual([]);
    await expect(
      new SerpApiAdapter("K", async () => json({ error: "Invalid API key" })).search(req),
    ).rejects.toMatchObject({ retryable: false });
    expect(new SerpApiAdapter("K").name).toBe("serpapi");
  });
});

describe("Brave", () => {
  it("adds the city to the query and caps count at 20", async () => {
    const fetchFn = jest.fn(async () =>
      json({ web: { results: [{ url: "https://a.com", title: "A", description: "d" }, { title: "x" }] } }),
    );
    const out = await new BraveAdapter("K", fetchFn).search(req, new AbortController().signal);
    expect(out).toEqual({
      credits: 1,
      results: [{ rank: 1, url: "https://a.com", title: "A", snippet: "d" }],
    });
    const [u, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.fromEntries(new URL(u).searchParams)).toEqual({
      q: "warehouse jobs Houston, Texas",
      count: "20",
      country: "US",
    });
    expect(init.headers).toMatchObject({ "x-subscription-token": "K" });
    expect(
      (await new BraveAdapter("K", async () => json({})).search({ ...req, location: null })).results,
    ).toEqual([]);
    expect(new BraveAdapter("K").name).toBe("brave");
  });
});

describe("FakeSearchAdapter", () => {
  it("is deterministic and respects num", async () => {
    const f = new FakeSearchAdapter();
    const a = await f.search({ ...req, query: "logistics jobs" });
    expect(a.results.map((r) => new URL(r.url).hostname)).toEqual([
      "www.indeed.com",
      "www.yelp.com",
      "houston-distribution.test",
      "houston-staffing.test",
      "houston-realty.test",
      "www.dhl.com",
    ]);
    expect((await f.search({ ...req, location: null, num: 2 })).results.map((r) => r.rank)).toEqual([1, 2]);
    expect(f.calls).toHaveLength(2);
  });
});

describe("SearchProviderRegistry", () => {
  const env = (fake: boolean) => ({ get: () => fake }) as unknown as ConfigService<never, true>;

  it("uses only the fake provider in fake mode", () => {
    const r = new SearchProviderRegistry(makeProvidersConfig(), env(true));
    expect(r.usingFake).toBe(true);
    expect(r.chain("serper").map((p) => p.name)).toEqual(["fake"]);
    expect(r.settings("fake")).toMatchObject({
      costPerCreditUsd: 0,
      monthlyBudgetUsd: Number.POSITIVE_INFINITY,
    });
  });

  it("orders preferred, default and fallbacks; skips disabled or keyless providers; caches adapters", () => {
    const providers = makeProvidersConfig((c) => {
      c.search.providers.serpapi.enabled = true;
      c.search.providers.brave.enabled = true;
      c.search.providers.custom = { ...c.search.providers.brave, api_key_env: "CUSTOM_KEY" };
    });
    const old = { ...process.env };
    process.env.SERPER_API_KEY = "s";
    process.env.BRAVE_API_KEY = "b";
    process.env.CUSTOM_KEY = "c";
    delete process.env.SERPAPI_API_KEY;
    try {
      const r = new SearchProviderRegistry(providers, env(false), async () => json({}));
      expect(r.names()).toEqual(["serper", "serpapi", "brave", "custom"]);
      expect(r.chain("brave").map((p) => p.name)).toEqual(["brave", "serper"]);
      expect(r.chain(null).map((p) => p.name)).toEqual(["serper", "brave"]);
      expect(r.chain("custom").map((p) => p.name)).toEqual(["serper", "brave"]); // no adapter for "custom"
      expect(r.chain(null)[0]).toBe(r.chain(null)[0]);
      expect(r.settings("serper")).toEqual({
        name: "serper",
        costPerCreditUsd: 0.001,
        monthlyBudgetUsd: 50,
        minIntervalMs: 200,
      });
      expect(() => r.settings("bing")).toThrow("Unknown search provider");
    } finally {
      process.env = old;
    }
  });

  it("returns an empty chain when no key is set", () => {
    const old = process.env.SERPER_API_KEY;
    delete process.env.SERPER_API_KEY;
    expect(new SearchProviderRegistry(makeProvidersConfig(), env(false)).chain(null)).toEqual([]);
    if (old !== undefined) process.env.SERPER_API_KEY = old;
  });
});
