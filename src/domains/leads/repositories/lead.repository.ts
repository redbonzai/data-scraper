import type { Tx } from "@core/database";
import type { CompanyDraft } from "../domain/company-draft.js";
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
  abstract listContacts(
    filter: ContactFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: ContactSummary[]; total: number }>;
  abstract findContact(id: string): Promise<ContactView | null>;
}
