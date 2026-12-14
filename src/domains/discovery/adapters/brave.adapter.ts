import {
  requestJson,
  str,
  type HttpFetch,
  type SearchProvider,
  type SearchRequest,
  type SearchResponse,
} from "./search-provider.port.js";

interface BraveBody {
  web?: { results?: { url?: unknown; title?: unknown; description?: unknown }[] };
}

/** Brave Search API (fallback). Has no location parameter, so the location is added to the query text. */
export class BraveAdapter implements SearchProvider {
  readonly name = "brave";

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
    private readonly endpoint = "https://api.search.brave.com/res/v1/web/search",
  ) {}

  async search(req: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const city = req.location?.split(",").slice(0, 2).join(",").trim();
    const params = new URLSearchParams({
      q: city ? `${req.query} ${city}` : req.query,
      count: String(Math.min(req.num, 20)),
      country: req.country.toUpperCase(),
    });
    const body = (await requestJson(this.name, this.fetchFn, `${this.endpoint}?${params.toString()}`, {
      method: "GET",
      headers: { accept: "application/json", "x-subscription-token": this.apiKey },
      ...(signal ? { signal } : {}),
    })) as BraveBody;
    const results = (body.web?.results ?? [])
      .map((r, i) => ({
        rank: i + 1,
        url: str(r.url) ?? "",
        title: str(r.title),
        snippet: str(r.description),
      }))
      .filter((r) => r.url !== "");
    return { results, credits: 1 };
  }
}
