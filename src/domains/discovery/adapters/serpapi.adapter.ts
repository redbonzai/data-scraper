import {
  requestJson,
  SearchProviderError,
  str,
  type HttpFetch,
  type SearchProvider,
  type SearchRequest,
  type SearchResponse,
} from "./search-provider.port.js";

interface SerpApiBody {
  organic_results?: { link?: unknown; title?: unknown; snippet?: unknown; position?: unknown }[];
  error?: unknown;
}

/** SerpApi Google engine (fallback). Bills one search per request regardless of result count. */
export class SerpApiAdapter implements SearchProvider {
  readonly name = "serpapi";

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
    private readonly endpoint = "https://serpapi.com/search.json",
  ) {}

  async search(req: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const params = new URLSearchParams({
      engine: "google",
      q: req.query,
      gl: req.country.toLowerCase(),
      hl: "en",
      num: String(req.num),
      api_key: this.apiKey,
    });
    if (req.location) params.set("location", req.location);
    const body = (await requestJson(this.name, this.fetchFn, `${this.endpoint}?${params.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      ...(signal ? { signal } : {}),
    })) as SerpApiBody;
    const error = str(body.error);
    // "Google hasn't returned any results" is an empty result, not a failure.
    if (error && !/hasn't returned any results/i.test(error))
      throw new SearchProviderError(this.name, error, false);
    const results = (body.organic_results ?? [])
      .map((r, i) => ({
        rank: typeof r.position === "number" ? r.position : i + 1,
        url: str(r.link) ?? "",
        title: str(r.title),
        snippet: str(r.snippet),
      }))
      .filter((r) => r.url !== "");
    return { results, credits: 1 };
  }
}
