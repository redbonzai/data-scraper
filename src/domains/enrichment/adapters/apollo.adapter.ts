import { z } from "zod";
import type { PeopleQuery, PersonCandidate, RevealedPerson } from "../domain/people.js";
import {
  EnrichmentError,
  type ContactFinder,
  type HttpFetch,
  type OrganizationJob,
  type ProviderOrganization,
} from "./contact-finder.port.js";

const BASE = "https://api.apollo.io/api/v1";
const TIMEOUT_MS = 30_000;
const s = z.string().nullish();

const searchBody = z.object({
  people: z
    .array(
      z.object({
        id: z.string(),
        first_name: s,
        last_name_obfuscated: s,
        title: s,
        has_email: z.boolean().nullish(),
      }),
    )
    .default([]),
});

const matchBody = z.object({
  person: z
    .object({
      id: z.string(),
      name: s,
      first_name: s,
      last_name: s,
      title: s,
      email: s,
      email_status: s,
      linkedin_url: s,
      city: s,
      state: s,
      country: s,
      organization: z.object({ primary_domain: s }).nullish(),
    })
    .nullish(),
});

const orgBody = z.object({
  organization: z.object({ id: z.string(), name: s }).nullish(),
});

const orgJobsBody = z.object({
  organization_job_postings: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        url: s,
        city: s,
        state: s,
        country: s,
        posted_at: s,
      }),
    )
    .default([]),
});

/** Jobs fetched in one page: Apollo charges per page and allows up to 10,000 per page. */
const JOBS_PER_PAGE = 1000;

/**
 * Apollo.io: People API Search (free, returns no contact details), People Enrichment by Apollo id (about one
 * credit when data is found), Organization Enrichment (1 credit) and Organization Job Postings (1 credit a page).
 * Personal emails and phone numbers are never requested.
 */
export class ApolloContactFinder implements ContactFinder {
  readonly provider = "apollo";

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: HttpFetch,
  ) {}

  async searchPeople(q: PeopleQuery): Promise<PersonCandidate[]> {
    const params = new URLSearchParams({ page: "1", per_page: "25", include_similar_titles: "true" });
    params.append("q_organization_domains_list[]", q.domain);
    params.append("contact_email_status[]", "verified");
    for (const t of q.titles) params.append("person_titles[]", t);
    for (const l of q.locations) params.append("person_locations[]", l);
    const body = await this.call(`${BASE}/mixed_people/api_search?${params.toString()}`, searchBody);
    return body.people.map((p) => ({
      id: p.id,
      firstName: p.first_name ?? "",
      lastNameMasked: p.last_name_obfuscated ?? null,
      title: p.title ?? null,
      hasEmail: p.has_email === true,
    }));
  }

  async reveal(personId: string): Promise<{ person: RevealedPerson | null; credits: number }> {
    const params = new URLSearchParams({
      id: personId,
      reveal_personal_emails: "false",
      reveal_phone_number: "false",
    });
    const { person: p } = await this.call(`${BASE}/people/match?${params.toString()}`, matchBody);
    if (!p) return { person: null, credits: 0 };
    const name = p.name ?? [p.first_name, p.last_name].filter(Boolean).join(" ");
    return {
      // Apollo charges one credit when it returns a person (demographics or email).
      credits: 1,
      person: {
        id: p.id,
        name: name.trim(),
        title: p.title ?? null,
        email: p.email ?? null,
        emailStatus: p.email_status ?? null,
        linkedinUrl: p.linkedin_url ?? null,
        city: p.city ?? null,
        state: p.state ?? null,
        country: p.country ?? null,
        organizationDomain: p.organization?.primary_domain ?? null,
      },
    };
  }

  async organizationByDomain(domain: string): Promise<ProviderOrganization | null> {
    const params = new URLSearchParams({ domain });
    const { organization } = await this.call(
      `${BASE}/organizations/enrich?${params.toString()}`,
      orgBody,
      "GET",
    );
    return organization ? { id: organization.id, name: organization.name ?? null } : null;
  }

  async organizationJobs(organizationId: string): Promise<OrganizationJob[]> {
    const params = new URLSearchParams({ page: "1", per_page: String(JOBS_PER_PAGE) });
    const body = await this.call(
      `${BASE}/organizations/${encodeURIComponent(organizationId)}/job_postings?${params.toString()}`,
      orgJobsBody,
      "GET",
    );
    return body.organization_job_postings.map((j) => ({
      id: j.id,
      title: j.title.trim(),
      url: j.url ?? null,
      city: j.city ?? null,
      state: j.state ?? null,
      country: j.country ?? null,
      postedAt: j.posted_at ?? null,
    }));
  }

  private async call<T>(url: string, schema: z.ZodType<T>, method: "GET" | "POST" = "POST"): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers: {
          "x-api-key": this.apiKey,
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new EnrichmentError("Apollo could not be reached", true);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 401) throw new EnrichmentError("Apollo rejected the API key");
      if (res.status === 403)
        throw new EnrichmentError(
          "Apollo refused this request: the API key or plan does not include this endpoint",
        );
      if (res.status === 429 || (res.status === 422 && /maximum number of api calls/i.test(text)))
        throw new EnrichmentError("Apollo's rate limit was reached", true);
      throw new EnrichmentError(`Apollo answered HTTP ${res.status}`, res.status >= 500);
    }
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new EnrichmentError("Apollo answered in an unexpected format");
    return parsed.data;
  }
}
