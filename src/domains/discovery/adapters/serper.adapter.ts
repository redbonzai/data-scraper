import { estimateCredits } from "../domain/search-profile.js";
import {
  requestJson,
  str,
  type HttpFetch,
  type SearchProvider,
  type SearchRequest,
  type SearchResponse,
} from "./search-provider.port.js";

interface SerperBody {
  organic?: { link?: unknown; title?: unknown; snippet?: unknown; position?: unknown }[];
  credits?: unknown;
}

/** Serper.dev Google Search API (Decision 0008). https://serper.dev */
export class SerperAdapter implements SearchProvider {
  readonly name = "serper";

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
    private readonly endpoint = "https://google.serper.dev/search",
  ) {}

  async search(req: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
    const body = (await requestJson(this.name, this.fetchFn, this.endpoint, {
      method: "POST",
      headers: { "x-api-key": this.apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        q: req.query,
        ...(req.location ? { location: req.location } : {}),
        gl: req.country.toLowerCase(),
        hl: "en",
        num: req.num,
      }),
      ...(signal ? { signal } : {}),
    })) as SerperBody;
    const results = (body.organic ?? [])
      .map((r, i) => ({
        rank: typeof r.position === "number" ? r.position : i + 1,
        url: str(r.link) ?? "",
        title: str(r.title),
        snippet: str(r.snippet),
      }))
      .filter((r) => r.url !== "");
    return { results, credits: typeof body.credits === "number" ? body.credits : estimateCredits(req.num) };
  }
}
