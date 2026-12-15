import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { NotFoundError } from "@core/error";
import { freshWindow } from "@domains/discovery";
import { EnrichmentService } from "@domains/enrichment";
import { isHiringTitle, LeadsService } from "@domains/leads";
import { ProjectsService } from "@domains/projects";
import { companyDomainOf, needsResolving, type HiringContact } from "../domain/hiring-contact.js";
import { freshnessIn, type JobPosting } from "../domain/job-posting.js";
import {
  HIRING_CONTACT_REPOSITORY,
  HIRING_CONTACTS_QUEUE,
  JOB_POSTING_REPOSITORY,
  JOBS_CLOCK,
} from "../jobs.tokens.js";
import { HiringContactRepository } from "../repositories/hiring-contact.repository.js";
import { JobPostingRepository } from "../repositories/job-posting.repository.js";

export const RESOLVE_CONTACT_JOB = "resolve-contact";
export type ResolveContactJobData = { postingId: string };
const BULK_LIMIT = 500;
const DAY = 86_400_000;

/**
 * Who to contact about a posting, in order: the person the posting names; a recruiting contact or inbox on the
 * company's own site; Apollo near the job; the company's general inbox (or main phone). Every step is recorded.
 */
@Injectable()
export class HiringContactsService {
  constructor(
    @Inject(HIRING_CONTACT_REPOSITORY) private readonly contacts: HiringContactRepository,
    @Inject(JOB_POSTING_REPOSITORY) private readonly postings: JobPostingRepository,
    private readonly projects: ProjectsService,
    private readonly leads: LeadsService,
    private readonly enrichment: EnrichmentService,
    private readonly providers: ProvidersConfigService,
    @InjectQueue(HIRING_CONTACTS_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(JOBS_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  private get cacheDays(): number {
    return this.providers.config.enrichment.hiring_contacts.cache_days;
  }

  /** Queues a lookup for a posting that is fresh and has no recent resolution. */
  async enqueueIfFresh(postingId: string): Promise<boolean> {
    const p = await this.postings.findById(postingId);
    if (!p || !(await this.isFresh(p))) return false;
    if (!needsResolving(await this.contacts.find(postingId), this.now(), this.cacheDays)) return false;
    await this.enqueue(postingId);
    return true;
  }

  /** Queues lookups for every fresh posting in the project that has none yet (or an old one). */
  async enqueueFresh(projectSlug: string): Promise<{ queued: number }> {
    const window = await this.window(projectSlug);
    const ids = await this.contacts.freshNeedingContact(
      projectSlug,
      window,
      new Date(this.now().getTime() - this.cacheDays * DAY),
      BULK_LIMIT,
    );
    for (const id of ids) await this.enqueue(id);
    return { queued: ids.length };
  }

  get(postingId: string): Promise<HiringContact | null> {
    return this.contacts.find(postingId);
  }

  getMany(postingIds: string[]): Promise<Map<string, HiringContact>> {
    return this.contacts.findMany(postingIds);
  }

  suppress(kind: "email" | "phone" | "domain", value: string): Promise<number> {
    return this.contacts.suppress(kind, value);
  }

  /** Works out the posting's hiring contact now. Reuses a recent result unless forced. */
  async resolve(postingId: string, opts: { force?: boolean } = {}): Promise<HiringContact> {
    const posting = await this.postings.findById(postingId);
    if (!posting) throw new NotFoundError("JobPosting", postingId);
    const existing = await this.contacts.find(postingId);
    if (existing && !opts.force && !needsResolving(existing, this.now(), this.cacheDays)) return existing;

    const titles = (await this.projects.getConfig(posting.projectSlug)).hiring_contacts.titles;
    const domain = companyDomainOf(posting.companyDomain, posting.contactEmail);
    const steps: string[] = [];
    const base = { postingId, emailStatus: null, credits: 0, resolvedAt: this.now() };
    const found = (
      c: Omit<
        HiringContact,
        "postingId" | "status" | "emailStatus" | "credits" | "resolvedAt" | "reason" | "steps"
      > &
        Partial<HiringContact>,
    ) => this.contacts.save({ ...base, status: "found", reason: null, ...c, steps });

    // 1. The posting names someone.
    if (posting.contactEmail || posting.contactPhone) {
      steps.push(`Posting names ${posting.contactName ?? "a contact"}`);
      const saved = domain
        ? await this.leads.saveHiringContact({
            domain,
            companyName: posting.companyName ?? domain,
            projectSlug: posting.projectSlug,
            source: "posting",
            name: posting.contactName,
            title: null,
            email: posting.contactEmail,
            phone: posting.contactPhone,
            linkedinUrl: null,
            country: posting.country,
            provenance: {
              pageId: null,
              url: posting.url,
              source: "posting",
              confidence: 0.95,
              evidence: posting.title,
              observedAt: this.now().toISOString(),
            },
          })
        : { companyId: null, contactId: null };
      return found({
        source: "posting",
        name: posting.contactName,
        title: null,
        email: posting.contactEmail,
        phone: posting.contactPhone,
        ...saved,
      });
    }
    if (!domain) {
      steps.push("The posting names no company website, so there is nothing to look up");
      return this.contacts.save({
        ...base,
        status: "none",
        source: null,
        name: null,
        title: null,
        email: null,
        phone: null,
        companyId: null,
        contactId: null,
        reason: "The posting names no company website",
        steps,
      });
    }

    // 2. The company's own site (Phase 4 extraction).
    const site = await this.leads.hiringOptions(domain, titles);
    const person = site?.people.find((p) => isHiringTitle(p.title, titles));
    if (site && person) {
      steps.push(`Company site: ${person.name}, ${person.title}`);
      return found({
        source: "site",
        name: person.name,
        title: person.title,
        email: person.email,
        phone: person.phone ?? site.phone,
        companyId: site.companyId,
        contactId: person.contactId,
      });
    }
    if (site?.hiringInboxes.length) {
      steps.push(`Company site: recruiting inbox ${site.hiringInboxes[0]}`);
      return found({
        source: "site",
        name: null,
        title: "Recruiting inbox",
        email: site.hiringInboxes[0],
        phone: site.phone,
        companyId: site.companyId,
        contactId: null,
      });
    }
    steps.push(site ? "Company site: no recruiting contact or inbox" : "Company site: not crawled yet");

    // 3. Apollo near the job.
    const apollo = await this.enrichment.findHiringPerson({
      domain,
      titles,
      city: posting.city,
      state: posting.state,
      country: posting.country,
      runId: posting.runId,
    });
    steps.push(...apollo.steps);
    if (apollo.person) {
      const p = apollo.person;
      const saved = await this.leads.saveHiringContact({
        domain,
        companyName: site?.companyName ?? posting.companyName ?? domain,
        projectSlug: posting.projectSlug,
        source: "enrichment",
        name: p.name,
        title: p.title,
        email: p.email,
        phone: null,
        linkedinUrl: p.linkedinUrl,
        country: posting.country,
        provenance: {
          pageId: null,
          url: null,
          source: "enrichment",
          confidence: 0.9,
          evidence: `Apollo: ${p.name}, ${p.title ?? ""}`.trim(),
          observedAt: this.now().toISOString(),
        },
      });
      return found({
        source: "enrichment",
        name: p.name,
        title: p.title,
        email: p.email,
        emailStatus: p.emailStatus,
        phone: site?.phone ?? null,
        credits: apollo.credits,
        ...saved,
      });
    }

    // 4. A shared inbox, or the main line for the call list.
    if (site?.generalInboxes.length || site?.phone) {
      const email = site.generalInboxes[0] ?? null;
      steps.push(email ? `Fallback: company inbox ${email}` : "Fallback: company main phone");
      return found({
        source: "inbox",
        name: null,
        title: email ? "Company inbox" : "Main phone",
        email,
        phone: site.phone,
        companyId: site.companyId,
        contactId: null,
        credits: apollo.credits,
        reason: apollo.reason,
      });
    }
    return this.contacts.save({
      ...base,
      status: "none",
      source: null,
      name: null,
      title: null,
      email: null,
      phone: null,
      companyId: site?.companyId ?? null,
      contactId: null,
      credits: apollo.credits,
      reason: apollo.reason ?? "No contact found",
      steps,
    });
  }

  private async enqueue(postingId: string): Promise<void> {
    await this.queue.add(RESOLVE_CONTACT_JOB, { postingId } satisfies ResolveContactJobData, {
      jobId: `contact-${postingId}`,
      attempts: 4,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: 500,
    });
  }

  private async window(projectSlug: string) {
    const { timezone, max_age_days } = (await this.projects.getConfig(projectSlug)).directed_searches;
    return freshWindow(this.now(), timezone, max_age_days);
  }

  private async isFresh(p: JobPosting): Promise<boolean> {
    return freshnessIn(p.postedOn, await this.window(p.projectSlug)) === "fresh";
  }
}
