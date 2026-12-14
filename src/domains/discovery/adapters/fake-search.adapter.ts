import { estimateCredits } from "../domain/search-profile.js";
import type { SearchProvider, SearchRequest, SearchResponse } from "./search-provider.port.js";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Deterministic offline provider for tests and local demos (SEARCH_FAKE=true; refused in production).
 * Each call returns a job board, a directory, a relevant local employer, a staffing agency, an unrelated
 * business and, for "logistics" queries, an enterprise watchlist domain. Domains use the reserved .test TLD.
 */
export class FakeSearchAdapter implements SearchProvider {
  readonly name = "fake";
  readonly calls: SearchRequest[] = [];

  search(req: SearchRequest): Promise<SearchResponse> {
    this.calls.push(req);
    const city = slug(req.location?.split(",")[0] ?? "nationwide");
    const results = [
      {
        url: `https://www.indeed.com/q-${slug(req.query)}-l-${city}-jobs.html`,
        title: `${req.query} jobs in ${city}`,
        snippet: "Apply to warehouse jobs now hiring.",
      },
      {
        url: `https://www.yelp.com/search?find_desc=warehouse&find_loc=${city}`,
        title: `Top 10 warehouses near ${city}`,
        snippet: "Reviews of local warehouse businesses.",
      },
      {
        url: `https://${city}-distribution.test/careers`,
        title: `${city} Distribution Center | Warehouse careers`,
        snippet: "We are hiring forklift operators and warehouse pickers at our fulfillment center.",
      },
      {
        url: `https://${city}-staffing.test/`,
        title: `${city} Staffing | Warehouse and logistics staffing`,
        snippet: "Logistics staffing agency placing material handlers and packers.",
      },
      {
        url: `https://${city}-realty.test/`,
        title: `${city} Real Estate`,
        snippet: "Homes for sale. Real estate agents near you.",
      },
      ...(/logistics/i.test(req.query)
        ? [{ url: "https://www.dhl.com/us-en/home/careers.html", title: "DHL careers", snippet: "Join DHL." }]
        : []),
    ].slice(0, req.num);
    return Promise.resolve({
      results: results.map((r, i) => ({ rank: i + 1, ...r })),
      credits: estimateCredits(req.num),
    });
  }
}
