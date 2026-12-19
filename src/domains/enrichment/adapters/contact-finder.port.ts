import type { PeopleQuery, PersonCandidate, RevealedPerson } from "../domain/people.js";

export class EnrichmentError extends Error {
  constructor(
    message: string,
    /** True when trying again later may work (timeouts, rate limits, 5xx). */
    readonly retryable = false,
  ) {
    super(message);
    this.name = "EnrichmentError";
  }
}

export interface ProviderOrganization {
  id: string;
  name: string | null;
}

/** A job the provider lists for a company (Apollo's organization job postings). */
export interface OrganizationJob {
  id: string;
  title: string;
  url: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  /** As the provider gives it (an ISO instant or date); null when it doesn't say. */
  postedAt: string | null;
}

/** A people-data provider. Searching is free; revealing a person's work email costs credits. */
export interface ContactFinder {
  readonly provider: string;
  searchPeople(q: PeopleQuery): Promise<PersonCandidate[]>;
  /** Returns the person with their work email (if the provider has one), and the credits the call used. */
  reveal(personId: string): Promise<{ person: RevealedPerson | null; credits: number }>;
  /** The provider's own record of a company, by domain (Apollo: Organization Enrichment, 1 credit). */
  organizationByDomain(domain: string): Promise<ProviderOrganization | null>;
  /** The company's open jobs (Apollo: Organization Job Postings, 1 credit per page). */
  organizationJobs(organizationId: string): Promise<OrganizationJob[]>;
}

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;
