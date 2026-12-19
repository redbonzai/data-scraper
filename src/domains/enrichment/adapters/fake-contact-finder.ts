import { getDomain } from "tldts";
import type { PeopleQuery, PersonCandidate, RevealedPerson } from "../domain/people.js";
import type { ContactFinder, OrganizationJob, ProviderOrganization } from "./contact-finder.port.js";

/**
 * Development and tests (ENRICHMENT_FAKE=true): deterministic people, no network, no credits charged by anyone.
 * Domains ending in ".nobody" have no one; the first person at "unverified.test" has an unverified email.
 */
export class FakeContactFinder implements ContactFinder {
  readonly provider = "apollo";

  searchPeople(q: PeopleQuery): Promise<PersonCandidate[]> {
    if (q.domain.endsWith(".nobody")) return Promise.resolve([]);
    // Only the widest search finds anyone at "anywhere.test", to exercise the location tiers.
    if (q.domain === "anywhere.test" && q.locations.length > 0) return Promise.resolve([]);
    const base = getDomain(q.domain) ?? q.domain;
    return Promise.resolve([
      {
        id: `fake-${base}-1`,
        firstName: "Jordan",
        lastNameMasked: "Re***r",
        title: "Senior Recruiter",
        hasEmail: true,
      },
      {
        id: `fake-${base}-2`,
        firstName: "Avery",
        lastNameMasked: "Ma***r",
        title: "Warehouse Manager",
        hasEmail: true,
      },
      {
        id: `fake-${base}-3`,
        firstName: "Sam",
        lastNameMasked: "Ac***t",
        title: "Accountant",
        hasEmail: false,
      },
    ]);
  }

  /** Every company is known except domains ending in ".nobody". */
  organizationByDomain(domain: string): Promise<ProviderOrganization | null> {
    if (domain.endsWith(".nobody")) return Promise.resolve(null);
    return Promise.resolve({ id: `org-${domain}`, name: domain.split(".")[0].toUpperCase() });
  }

  /** Two warehouse jobs and one that isn't (filtered by the project's title rules); none at "nojobs.test". */
  organizationJobs(organizationId: string): Promise<OrganizationJob[]> {
    const domain = organizationId.replace(/^org-/, "");
    if (domain === "nojobs.test") return Promise.resolve([]);
    const job = (n: number, title: string, city: string): OrganizationJob => ({
      id: `${organizationId}-job-${n}`,
      title,
      url: `https://${domain}/jobs/${n}`,
      city,
      state: "Texas",
      country: "United States",
      postedAt: null,
    });
    return Promise.resolve([
      job(1, "Warehouse Associate", "Austin"),
      job(2, "Forklift Operator", "Dallas"),
      job(3, "Software Engineer", "Austin"),
    ]);
  }

  reveal(personId: string): Promise<{ person: RevealedPerson | null; credits: number }> {
    const m = /^fake-(.+)-(\d)$/.exec(personId);
    if (!m) return Promise.resolve({ person: null, credits: 0 });
    const domain = m[1];
    const first = m[2] === "1" ? "Jordan" : "Avery";
    const last = m[2] === "1" ? "Reyes" : "Moore";
    return Promise.resolve({
      credits: 1,
      person: {
        id: personId,
        name: `${first} ${last}`,
        title: m[2] === "1" ? "Senior Recruiter" : "Warehouse Manager",
        email: `${first.toLowerCase()}.${last.toLowerCase()}@${domain}`,
        emailStatus: domain === "unverified.test" && m[2] === "1" ? "unverified" : "verified",
        linkedinUrl: null,
        city: null,
        state: null,
        country: "United States",
        organizationDomain: domain,
      },
    });
  }
}
