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

/** A people-data provider. Searching is free; revealing a person's work email costs credits. */
export interface ContactFinder {
  readonly provider: string;
  searchPeople(q: PeopleQuery): Promise<PersonCandidate[]>;
  /** Returns the person with their work email (if the provider has one), and the credits the call used. */
  reveal(personId: string): Promise<{ person: RevealedPerson | null; credits: number }>;
}

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;
