/** Port for web search APIs (Decision 0004). Adapters live next to this file; every port has a fake. */
export interface SearchRequest {
  query: string;
  /** Location in Google/Serper canonical form ("Houston, Texas, United States"), or null for no location. */
  location: string | null;
  /** Results wanted (1-100). */
  num: number;
  /** ISO 3166 alpha-2 country, e.g. "US". */
  country: string;
}

export interface SearchResult {
  rank: number;
  url: string;
  title: string | null;
  snippet: string | null;
}

export interface SearchResponse {
  results: SearchResult[];
  /** Credits (or requests) the provider billed for this call. */
  credits: number;
}

export interface SearchProvider {
  readonly name: string;
  search(req: SearchRequest, signal?: AbortSignal): Promise<SearchResponse>;
}

/** A failed search call. `retryable` = worth trying again or with a fallback provider (429, 5xx, network). */
export class SearchProviderError extends Error {
  constructor(
    readonly provider: string,
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(`${provider}: ${message}`);
    this.name = "SearchProviderError";
  }
}

export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Shared HTTP handling: maps transport and status failures to SearchProviderError and parses JSON. */
export async function requestJson(
  provider: string,
  fetchFn: HttpFetch,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch (err) {
    throw new SearchProviderError(
      provider,
      `network error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    const auth = res.status === 401 || res.status === 403;
    const detail = text.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new SearchProviderError(
      provider,
      auth ? `rejected the API key (HTTP ${res.status})` : `HTTP ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status === 429 || res.status >= 500,
      res.status,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SearchProviderError(provider, "returned invalid JSON", true, res.status);
  }
}

export const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
