import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { ConflictError, NotFoundError, ValidationError } from "@core/error";
import { LlmClient } from "@core/llm";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { SuppressionsService, type SuppressionMatcher } from "@domains/compliance";
import { JobPostingsService, type JobPostingView } from "@domains/jobs";
import { LeadsService } from "@domains/leads";
import { ProjectsService } from "@domains/projects";
import { variantFor } from "../domain/ab-test.js";
import { AUTOMATIC_REVIEWER } from "../domain/automatic.js";
import type { Campaign } from "../domain/campaign.js";
import { checkEligibility } from "../domain/eligibility.js";
import { acceptParagraph, paragraphPrompt, talkingPoints } from "../domain/paragraph.js";
import {
  footer,
  fullText,
  mergeValues,
  reasonLine,
  renderTemplate,
  type DraftJob,
} from "../domain/render.js";
import type { Draft, DraftFilter, DraftStatus, DraftView } from "../domain/views.js";
import { OUTREACH_CLOCK, OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { CampaignsService } from "./campaigns.service.js";
import { OutreachLinksService } from "./links.service.js";

export interface GenerateResult {
  created: number;
  calls: number;
  /** Contacts left out, by reason ("On the do-not-contact list": 2, …). */
  skipped: Record<string, number>;
  /** Variant B drafts that fell back to the plain template. */
  paragraphFallbacks: number;
  /** Automatic mode: new drafts the system approved (they go out with the send tick). */
  autoApproved: number;
}

interface Group {
  key: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  title: string | null;
  source: string;
  contactId: string | null;
  companyId: string | null;
  companyName: string;
  companyDomain: string | null;
  postings: JobPostingView[];
}

const DAY = 86_400_000;

/** Lookups shared while rendering one page of drafts, so each campaign and project is read once. */
interface ViewCache {
  campaigns: Map<string, Campaign>;
  addresses: Map<string, string>;
}
const newViewCache = (): ViewCache => ({ campaigns: new Map(), addresses: new Map() });
const job = (p: JobPostingView): DraftJob => ({
  id: p.id,
  title: p.title,
  city: p.city,
  state: p.state,
  postedOn: p.postedOn,
  url: p.url,
});

/**
 * Drafts one email per contact per company (all of the company's fresh jobs in one email) and a call-list entry per
 * business phone. Every contact passes the eligibility rules first. Variant B gets a short paragraph from Claude.
 */
@Injectable()
export class DraftsService {
  private readonly logger = new Logger(DraftsService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    private readonly campaigns: CampaignsService,
    private readonly jobs: JobPostingsService,
    private readonly leads: LeadsService,
    private readonly suppressions: SuppressionsService,
    private readonly projects: ProjectsService,
    private readonly links: OutreachLinksService,
    private readonly llm: LlmClient,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async generate(campaignId: string, actor: string | null): Promise<GenerateResult> {
    const campaign = await this.campaigns.find(campaignId);
    if (campaign.status !== "active") throw new ConflictError("Activate the campaign before creating drafts");
    const cfg = (await this.projects.getConfig(campaign.projectSlug)).outreach;
    const groups = this.group(await this.freshWithContacts(campaign.projectSlug));
    const matcher = await this.suppressions.matcher();
    const emails = groups.flatMap((g) => (g.email ? [g.email] : []));
    const [drafted, recent, replied, phones] = await Promise.all([
      this.repo.draftedEmails(campaignId),
      this.repo.emailedSince(emails, new Date(this.now().getTime() - cfg.recontact_days * DAY)),
      this.repo.everReplied(emails),
      this.repo.knownPhones(campaignId),
    ]);
    const policies = new Map<string, "full" | "generic_inboxes_only">();
    const result: GenerateResult = {
      created: 0,
      calls: 0,
      skipped: {},
      paragraphFallbacks: 0,
      autoApproved: 0,
    };
    const createdIds: string[] = [];
    const skip = (reason: string) => (result.skipped[reason] = (result.skipped[reason] ?? 0) + 1);

    for (const g of groups) {
      const domainSuppressed =
        matcher.domainSuppressed(g.companyDomain) ||
        (!!g.email && matcher.domainSuppressed(g.email.split("@")[1] ?? null));
      // Call list: any business phone that is not suppressed (a person dials; nothing is automatic).
      if (g.phone && !phones.has(g.phone) && !domainSuppressed && !matcher.matches("phone", g.phone)) {
        const call = await this.repo.createCall({
          campaignId,
          projectSlug: campaign.projectSlug,
          companyId: g.companyId,
          companyName: g.companyName,
          phone: g.phone,
          contactName: g.name,
          contactTitle: g.title,
          postingIds: g.postings.map((p) => p.id),
          jobs: g.postings.map(job),
          talkingPoints: talkingPoints(g.companyName, g.postings.map(job), campaign.salesCopy),
        });
        phones.add(g.phone);
        if (call) result.calls++;
      }
      if (!g.email) continue;
      const verdict = checkEligibility({
        email: g.email,
        personal: !!g.name,
        suppressedEmail: matcher.matches("email", g.email),
        suppressedDomain: domainSuppressed,
        personalData: await this.policy(g.companyId, policies),
        alreadyInCampaign: drafted.has(g.email),
        contactedRecently: recent.has(g.email),
        everReplied: replied.has(g.email),
        freshJobs: g.postings.length,
      });
      if (!verdict.ok) {
        skip(verdict.reason);
        continue;
      }
      const draft = await this.createDraft(campaign, g, g.email);
      drafted.add(g.email);
      // Null: another generation run drafted this contact a moment ago (unique per campaign and address).
      if (!draft) {
        skip("Already in this campaign");
        continue;
      }
      result.created++;
      createdIds.push(draft.id);
      if (draft.paragraphFallback) result.paragraphFallbacks++;
    }
    // Automatic mode: the new drafts are approved by the system (re-checked against the do-not-contact list), so the
    // send tick sends them inside the window and caps. Drafts already waiting for a person are left for the person.
    if (campaign.mode === "automatic" && createdIds.length)
      result.autoApproved = (await this.review(createdIds, "approve", AUTOMATIC_REVIEWER)).approved;
    await this.audit.record({
      actor,
      action: "outreach.drafts.generate",
      entityType: "OutreachCampaign",
      entityId: campaignId,
      after: result,
    });
    return result;
  }

  async list(f: DraftFilter, page?: number, pageSize?: number): Promise<PaginatedResult<DraftView>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.repo.listDrafts(f, pg.skip, pg.take);
    const cache = newViewCache();
    const views = [];
    for (const d of rows) views.push(await this.view(d, cache));
    return paginate(views, total, pg);
  }

  async get(id: string): Promise<DraftView> {
    return this.view(await this.find(id), newViewCache());
  }

  /** Edits the subject or body of a pending draft (the footer is never part of the body, so it can't be removed). */
  async edit(
    id: string,
    change: { subject?: string; body?: string },
    actor: string | null,
  ): Promise<DraftView> {
    const before = await this.find(id);
    if (before.status !== "pending")
      throw new ConflictError(`Only pending drafts can be edited (this one is ${before.status})`);
    if (change.body !== undefined && !change.body.trim())
      throw new ValidationError("The body can't be empty", { field: "body" });
    const after = await this.repo.updateDraft(id, {
      ...(change.subject !== undefined ? { subject: change.subject.trim() } : {}),
      ...(change.body !== undefined ? { body: change.body.trim() } : {}),
    });
    await this.audit.record({
      actor,
      action: "outreach.draft.edit",
      entityType: "OutreachDraft",
      entityId: id,
      before: { subject: before.subject, body: before.body },
      after: { subject: after.subject, body: after.body },
    });
    return this.get(id);
  }

  /**
   * Approves or rejects pending drafts. Approval re-checks the do-not-contact list: a draft whose contact was
   * suppressed since it was created is cancelled instead.
   */
  async review(
    ids: string[],
    decision: "approve" | "reject",
    actor: string | null,
    reason?: string,
  ): Promise<{ approved: number; rejected: number; cancelled: number; skipped: number }> {
    const out = { approved: 0, rejected: 0, cancelled: 0, skipped: 0 };
    const matcher: SuppressionMatcher | null =
      decision === "approve" ? await this.suppressions.matcher() : null;
    for (const id of [...new Set(ids)]) {
      const d = await this.repo.findDraft(id);
      if (!d || d.status !== "pending") {
        out.skipped++;
        continue;
      }
      const suppressed =
        matcher &&
        (matcher.matches("email", d.contactEmail) ||
          matcher.domainSuppressed(d.contactEmail.split("@")[1] ?? null) ||
          matcher.domainSuppressed(d.companyDomain));
      const status: DraftStatus = suppressed ? "cancelled" : decision === "approve" ? "approved" : "rejected";
      await this.repo.updateDraft(id, {
        status,
        reviewedBy: actor,
        reviewedAt: this.now(),
        rejectReason:
          status === "rejected"
            ? reason?.trim() || null
            : status === "cancelled"
              ? "On the do-not-contact list"
              : null,
      });
      await this.audit.record({
        actor,
        action: `outreach.draft.${status === "approved" ? "approve" : status === "rejected" ? "reject" : "cancel"}`,
        entityType: "OutreachDraft",
        entityId: id,
        before: { status: d.status },
        after: { status },
      });
      out[status === "approved" ? "approved" : status === "rejected" ? "rejected" : "cancelled"]++;
    }
    return out;
  }

  private async find(id: string): Promise<Draft> {
    const d = await this.repo.findDraft(id);
    if (!d) throw new NotFoundError("Draft", id);
    return d;
  }

  private async view(d: Draft, cache: ViewCache): Promise<DraftView> {
    let c = cache.campaigns.get(d.campaignId);
    if (!c) {
      c = await this.campaigns.find(d.campaignId);
      cache.campaigns.set(c.id, c);
    }
    let postal_address = cache.addresses.get(c.projectSlug);
    if (postal_address === undefined) {
      postal_address = (await this.projects.getConfig(c.projectSlug)).outreach.postal_address;
      cache.addresses.set(c.projectSlug, postal_address);
    }
    const unsubscribeUrl = this.links.unsubscribeUrl(d.id);
    const text = fullText(
      d.body,
      footer({
        senderName: c.senderName,
        postalAddress: postal_address,
        reason: reasonLine(d.companyName, d.jobs),
        unsubscribeUrl,
      }),
    );
    return {
      ...d,
      campaignName: c.name,
      senderEmail: c.senderEmail,
      senderName: c.senderName,
      text,
      unsubscribeUrl,
      mediaKitLink: this.links.mediaKitLink(d.id),
    };
  }

  private async createDraft(campaign: Campaign, g: Group, email: string): Promise<Draft | null> {
    const id = crypto.randomUUID();
    const variant = campaign.abWinner ?? (campaign.abTestActive ? variantFor(campaign.id, email) : "B");
    const jobs = g.postings.map(job);
    let personalParagraph: string | null = null;
    let paragraphFallback = false;
    if (variant === "B") {
      personalParagraph = await this.paragraph(campaign, g, jobs);
      paragraphFallback = personalParagraph === null;
    }
    const values = mergeValues({
      contactName: g.name,
      companyName: g.companyName,
      jobs,
      personalParagraph,
      mediaKitLink: this.links.mediaKitLink(id),
      senderName: campaign.senderName,
    });
    return this.repo.createDraft({
      id,
      campaignId: campaign.id,
      projectSlug: campaign.projectSlug,
      companyId: g.companyId,
      companyName: g.companyName,
      companyDomain: g.companyDomain,
      contactEmail: email,
      contactName: g.name,
      contactTitle: g.title,
      contactSource: g.source,
      contactId: g.contactId,
      postingIds: g.postings.map((p) => p.id),
      jobs,
      variant,
      personalParagraph,
      paragraphFallback,
      subject: renderTemplate(campaign.subjectTemplate, values),
      body: renderTemplate(campaign.bodyTemplate, values),
    });
  }

  /** Claude's paragraph, or null when Claude is not configured, fails, or writes something we won't send. */
  private async paragraph(campaign: Campaign, g: Group, jobs: DraftJob[]): Promise<string | null> {
    if (!this.llm.enabled) return null;
    const excerpts = g.postings.map((p) => p.excerpt ?? "");
    try {
      const { system, prompt } = paragraphPrompt({
        companyName: g.companyName,
        contactName: g.name,
        jobs,
        excerpts,
        salesCopy: campaign.salesCopy,
      });
      const res = await this.llm.complete({ system, prompt, maxTokens: 200, purpose: "outreach_paragraph" });
      const sources = [
        campaign.salesCopy,
        ...excerpts,
        ...jobs.map((j) => `${j.title} ${j.city ?? ""} ${j.state ?? ""} ${j.postedOn ?? ""}`),
      ].join(" ");
      return acceptParagraph(res.text, sources);
    } catch (err) {
      this.logger.warn(
        `Personal paragraph failed for ${g.companyName}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  private async policy(
    companyId: string | null,
    cache: Map<string, "full" | "generic_inboxes_only">,
  ): Promise<"full" | "generic_inboxes_only"> {
    // Fresh postings are US-only today; a contact without a company record is a US posting's.
    if (!companyId) return "full";
    const known = cache.get(companyId);
    if (known) return known;
    // Fail closed: a company we can't read is treated as generic-inboxes-only.
    const policy = await this.leads
      .getCompany(companyId)
      .then((c) => c.personalData)
      .catch(() => "generic_inboxes_only" as const);
    cache.set(companyId, policy);
    return policy;
  }

  private async freshWithContacts(projectSlug: string): Promise<JobPostingView[]> {
    const out: JobPostingView[] = [];
    for (let page = 1; ; page++) {
      const res = await this.jobs.list(
        { projectSlug, freshness: "fresh", hiringContact: "found" },
        page,
        100,
      );
      out.push(...res.data);
      if (page >= res.meta.totalPages) break;
    }
    return out;
  }

  /** One group per contact (email, else phone) per company. */
  private group(postings: JobPostingView[]): Group[] {
    const groups = new Map<string, Group>();
    for (const p of postings) {
      const c = p.hiringContact;
      if (!c || c.status !== "found" || (!c.email && !c.phone)) continue;
      const company = c.companyId ?? p.companyId ?? p.companyDomain ?? p.companyName ?? p.id;
      const key = `${company}|${c.email?.toLowerCase() ?? c.phone}`;
      const g = groups.get(key);
      if (g) g.postings.push(p);
      else
        groups.set(key, {
          key,
          email: c.email?.toLowerCase() ?? null,
          phone: c.phone,
          name: c.name,
          title: c.title,
          source: c.source ?? "posting",
          contactId: c.contactId,
          companyId: c.companyId ?? p.companyId,
          companyName: p.companyName ?? p.companyDomain ?? "the company",
          companyDomain: p.companyDomain,
          postings: [p],
        });
    }
    return [...groups.values()];
  }
}
