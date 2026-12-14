import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { TransactionRunner } from "@core/database";
import { NotFoundError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { decidePolicy, SuppressionsService, type SuppressionKind } from "@domains/compliance";
import { SitesService } from "@domains/crawling";
import { ExtractionService } from "@domains/extraction";
import { ProjectsService } from "@domains/projects";
import { buildCompanyDraft, hasNanpPhone, inferCountry } from "../domain/company-draft.js";
import type {
  CompanyFilter,
  CompanySummary,
  CompanyView,
  ContactFilter,
  ContactSummary,
  ContactView,
} from "../domain/views.js";
import { LEAD_REPOSITORY, LEADS_CLOCK } from "../leads.tokens.js";
import { LeadRepository } from "../repositories/lead.repository.js";

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    @Inject(LEAD_REPOSITORY) private readonly leads: LeadRepository,
    private readonly extraction: ExtractionService,
    private readonly sites: SitesService,
    private readonly projects: ProjectsService,
    private readonly suppressions: SuppressionsService,
    private readonly tx: TransactionRunner,
    @Optional() @Inject(LEADS_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Rebuilds the company for one site from all of its extracted pages. Idempotent: running it twice gives the
   * same rows. Returns null when nothing has been extracted from the site yet.
   */
  async rebuildFromSite(siteId: string): Promise<string | null> {
    const [{ domain, findings, pages }, site] = await Promise.all([
      this.extraction.siteFindings(siteId),
      this.sites.get(siteId),
    ]);
    if (!pages.some((p) => p.status === "done")) return null;

    const settings = await Promise.all(
      site.projects.map((slug) =>
        this.projects
          .get(slug)
          .then((p) => p.regions)
          .catch(() => []),
      ),
    );
    const watchlists = await Promise.all(
      site.projects.map((slug) =>
        this.projects
          .getConfig(slug)
          .then((c) => c.enterprise_watchlist)
          .catch(() => [] as string[]),
      ),
    );
    const country = inferCountry(findings, domain);
    const policy = decidePolicy({ country, domain, hasNanpPhone: hasNanpPhone(findings) }, settings);
    const draft = buildCompanyDraft({
      domain,
      findings,
      policy,
      country,
      suppressions: await this.suppressions.matcher(),
      enterprise: watchlists.some((w) => w.includes(domain)),
      now: this.now(),
    });
    const at = this.now();
    const companyId = await this.tx.run(async (tx) => {
      const id = await this.leads.saveDraft(draft, site.projects, at, tx);
      await this.sites.linkCompany(siteId, id, tx);
      return id;
    });
    this.logger.debug(`Company ${companyId} rebuilt from ${domain} (${policy.reason})`);
    return companyId;
  }

  applySuppression(kind: SuppressionKind, value: string): Promise<number> {
    return this.leads.applySuppression(kind, value);
  }

  async listCompanies(
    filter: CompanyFilter,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<CompanySummary>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.leads.listCompanies(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async getCompany(id: string): Promise<CompanyView> {
    const c = await this.leads.findCompany(id);
    if (!c) throw new NotFoundError("Company", id);
    return c;
  }

  async companyContacts(
    id: string,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<ContactSummary>> {
    await this.getCompany(id);
    return this.listContacts({ companyId: id }, page, pageSize);
  }

  async listContacts(
    filter: ContactFilter,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<ContactSummary>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.leads.listContacts(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async getContact(id: string): Promise<ContactView> {
    const c = await this.leads.findContact(id);
    if (!c) throw new NotFoundError("Contact", id);
    return c;
  }
}
