import type { Tx } from "@core/database";
import type { CompanyDraft } from "../domain/company-draft.js";
import type { HiringContactInput, HiringOptions } from "../domain/hiring.js";
import type {
  CompanyFilter,
  CompanySummary,
  CompanyView,
  ContactFilter,
  ContactSummary,
  ContactView,
} from "../domain/views.js";

export abstract class LeadRepository {
  /**
   * Writes the draft for its domain, replacing what earlier scrapes produced and keeping manual or enriched data.
   * Serialised per domain with an advisory lock. Returns the company id.
   */
  abstract saveDraft(draft: CompanyDraft, projectSlugs: string[], at: Date, tx: Tx): Promise<string>;
  abstract applySuppression(kind: "email" | "phone" | "domain", value: string): Promise<number>;
  abstract listCompanies(
    filter: CompanyFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: CompanySummary[]; total: number }>;
  abstract findCompany(id: string): Promise<CompanyView | null>;
  /** Company ids keyed by registrable domain, for the domains that have one. */
  abstract companyIdsByDomain(domains: string[]): Promise<Map<string, string>>;
  abstract listContacts(
    filter: ContactFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: ContactSummary[]; total: number }>;
  abstract findContact(id: string): Promise<ContactView | null>;
  /** Unsuppressed people and inboxes the company's own site gave, or null when there is no such company. */
  abstract hiringOptions(domain: string): Promise<HiringOptions | null>;
  /**
   * Keeps a hiring contact: creates the company when it is new (linked to the project), upserts the named person
   * and their email and phone as contact points. Suppression flags are applied. Returns the ids.
   */
  abstract saveHiringContact(
    input: HiringContactInput,
    policy: { region: string | null; personalData: "full" | "generic_inboxes_only" },
    suppressed: { email: boolean; phone: boolean; domain: boolean },
    at: Date,
  ): Promise<{ companyId: string; contactId: string | null }>;
}
