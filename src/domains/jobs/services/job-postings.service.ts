import { Inject, Injectable, Optional } from "@nestjs/common";
import { NotFoundError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { SuppressionsService, type SuppressionKind } from "@domains/compliance";
import type { JobPostingFoundPayload } from "@domains/discovery";
import { LeadsService } from "@domains/leads";
import { ProjectsService } from "@domains/projects";
import {
  freshnessIn,
  jobWindow,
  type JobPosting,
  type JobPostingFilter,
  type JobPostingView,
  type JobWindow,
} from "../domain/job-posting.js";
import { HIRING_CONTACT_REPOSITORY, JOB_POSTING_REPOSITORY, JOBS_CLOCK } from "../jobs.tokens.js";
import { HiringContactRepository } from "../repositories/hiring-contact.repository.js";
import { JobPostingRepository, type JobPostingDraft } from "../repositories/job-posting.repository.js";

/** Openings from directed searches, company sites, job boards and Apollo: stored once each, freshness worked out on read. */
@Injectable()
export class JobPostingsService {
  constructor(
    @Inject(JOB_POSTING_REPOSITORY) private readonly postings: JobPostingRepository,
    private readonly projects: ProjectsService,
    private readonly leads: LeadsService,
    private readonly suppressions: SuppressionsService,
    @Inject(HIRING_CONTACT_REPOSITORY) private readonly hiringContacts: HiringContactRepository,
    @Optional() @Inject(JOBS_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** A posting a directed search found. Idempotent: the same posting found again updates its row. */
  saveFound(p: JobPostingFoundPayload): Promise<string> {
    // The employer's website only helps find its domain; it isn't stored on the posting.
    const { companyUrl: _companyUrl, ...posting } = p;
    return this.save({ ...posting, origin: "directed" });
  }

  /** Stores one posting of any origin. Suppressed contact details are never stored. */
  async save(d: JobPostingDraft): Promise<string> {
    const matcher = await this.suppressions.matcher();
    const blocked = matcher.domainSuppressed(d.companyDomain);
    const allowed = (type: "email" | "phone", v: string | null) =>
      v !== null && !blocked && !matcher.matches(type, v) ? v : null;
    const email = allowed("email", d.contactEmail);
    const phone = allowed("phone", d.contactPhone);
    return this.postings.save(
      { ...d, contactEmail: email, contactPhone: phone, contactName: email || phone ? d.contactName : null },
      this.now(),
    );
  }

  closeMissing(q: Parameters<JobPostingRepository["closeMissing"]>[0]): Promise<number> {
    return this.postings.closeMissing(q, this.now());
  }

  async list(
    filter: JobPostingFilter,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<JobPostingView>> {
    const window = await this.window(filter.projectSlug);
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.postings.list(filter, window, pg.skip, pg.take);
    return paginate(await this.views(rows, window), total, pg);
  }

  async get(id: string): Promise<JobPostingView> {
    const p = await this.postings.findById(id);
    if (!p) throw new NotFoundError("JobPosting", id);
    return (await this.views([p], await this.window(p.projectSlug)))[0];
  }

  applySuppression(kind: SuppressionKind, value: string): Promise<number> {
    return this.postings.clearContact(kind, value);
  }

  private async window(projectSlug: string): Promise<JobWindow> {
    const { timezone, max_age_days } = (await this.projects.getConfig(projectSlug)).directed_searches;
    return jobWindow(this.now(), timezone, max_age_days);
  }

  private async views(rows: JobPosting[], window: JobWindow): Promise<JobPostingView[]> {
    const domains = [...new Set(rows.map((r) => r.companyDomain).filter((d): d is string => d !== null))];
    const [ids, contacts] = await Promise.all([
      this.leads.companyIdsByDomain(domains),
      this.hiringContacts.findMany(rows.map((r) => r.id)),
    ]);
    return rows.map((r) => ({
      ...r,
      freshness: freshnessIn(r, window),
      companyId: (r.companyDomain && ids.get(r.companyDomain)) || contacts.get(r.id)?.companyId || null,
      hiringContact: contacts.get(r.id) ?? null,
    }));
  }
}
