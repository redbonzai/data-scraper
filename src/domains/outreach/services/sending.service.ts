import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { ProvidersConfigService } from "@core/config";
import { ConflictError, NotFoundError } from "@core/error";
import { SuppressionsService } from "@domains/compliance";
import { LeadsService } from "@domains/leads";
import { ProjectsService } from "@domains/projects";
import { MailProviderError, type MailProvider } from "../adapters/mail-provider.port.js";
import type { Campaign } from "../domain/campaign.js";
import { AUTOMATIC_REVIEWER } from "../domain/automatic.js";
import { checkEligibility } from "../domain/eligibility.js";
import { buildMessage, domainOf, toGmailRaw } from "../domain/message.js";
import { startOfLocalDay, windowOpen } from "../domain/schedule.js";
import type { Draft } from "../domain/views.js";
import {
  MAIL_PROVIDER,
  OUTREACH_CLOCK,
  OUTREACH_REPOSITORY,
  OUTREACH_SEND_QUEUE,
} from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { DraftsService } from "./drafts.service.js";
import { MailboxesService } from "./mailboxes.service.js";

export const SEND_TICK_JOB = "send-tick";
export const SEND_DRAFT_JOB = "send-draft";
export interface SendJobData {
  draftId: string;
}

export type SendOutcome = "sent" | "already_sent" | "cancelled" | "failed" | "deferred" | "skipped";

const DAY = 86_400_000;

/**
 * Sends approved drafts through each sender's own mailbox. A tick (every minute, worker) picks at most one draft per
 * mailbox that may go now: campaign active, inside its window, under the campaign's daily cap and the mailbox's
 * daily cap, and at least min_seconds_between_sends after the mailbox's last email. Each send job claims its draft
 * atomically, re-checks eligibility, and sets a Message-ID that makes a retry find an email Gmail already accepted.
 */
@Injectable()
export class SendingService {
  private readonly logger = new Logger(SendingService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
    @InjectQueue(OUTREACH_SEND_QUEUE) private readonly queue: Queue,
    private readonly mailboxes: MailboxesService,
    private readonly drafts: DraftsService,
    private readonly suppressions: SuppressionsService,
    private readonly leads: LeadsService,
    private readonly projects: ProjectsService,
    private readonly providers: ProvidersConfigService,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  get enabled(): boolean {
    return this.providers.config.outreach.gmail.enabled;
  }

  /** Worker tick: queues the drafts that may be sent now. Returns how many were queued. */
  async tick(): Promise<{ queued: number; reason?: string }> {
    if (!this.enabled) return { queued: 0, reason: "Sending is off (outreach.gmail.enabled)" };
    const cfg = this.providers.config.outreach.gmail;
    const now = this.now();
    const usedMailboxes = new Set<string>();
    let queued = 0;
    for (const c of await this.repo.activeCampaigns()) {
      const sender = c.senderEmail.toLowerCase();
      if (usedMailboxes.has(sender)) continue;
      const { timezone } = (await this.projects.getConfig(c.projectSlug)).outreach;
      if (!windowOpen(now, timezone, c)) continue;
      const mailbox = await this.mailboxes.findByEmail(sender);
      if (mailbox?.status !== "connected") continue;
      if (
        mailbox.lastSentAt &&
        now.getTime() - mailbox.lastSentAt.getTime() < cfg.min_seconds_between_sends * 1000
      )
        continue;
      const dayStart = startOfLocalDay(now, timezone);
      if ((await this.repo.sentByCampaignSince(c.id, dayStart)) >= c.dailyCap) continue;
      if ((await this.repo.sentBySenderSince(sender, dayStart)) >= cfg.per_mailbox_daily_cap) continue;
      const next = await this.repo.nextApproved(c.id);
      if (!next) continue;
      await this.queue.add(SEND_DRAFT_JOB, { draftId: next.id } satisfies SendJobData, {
        jobId: `send-${next.id}`,
        attempts: 1, // a failed attempt goes back to approved and the next tick tries again, paced
        removeOnComplete: true,
        removeOnFail: 200,
      });
      usedMailboxes.add(sender);
      queued++;
    }
    return { queued };
  }

  /** Worker: sends one draft. Never throws for expected outcomes; the draft's status and last_error say what happened. */
  async send(draftId: string): Promise<SendOutcome> {
    const d = await this.repo.findDraft(draftId);
    if (!d || (d.status !== "approved" && d.status !== "sending")) return "skipped";
    const c = await this.repo.findCampaign(d.campaignId);
    if (!c) return "skipped";
    if (!this.enabled || c.status !== "active") {
      if (d.status === "sending") await this.repo.endSendAttempt(d.id, "approved", "Sending is paused");
      return "deferred";
    }
    // A draft the system approved goes out only while its campaign is still automatic; otherwise it goes back to a person.
    if (d.reviewedBy === AUTOMATIC_REVIEWER && c.mode !== "automatic") {
      if (d.status === "sending") await this.repo.endSendAttempt(d.id, "approved", "Back in approval mode");
      await this.repo.revertAutomaticApprovals(c.id);
      return "deferred";
    }
    const messageIdHeader = d.messageIdHeader ?? `${d.id}@${domainOf(c.senderEmail)}`;
    if (d.status === "approved" && !(await this.repo.claimForSending(d.id, messageIdHeader)))
      return "skipped";

    const mailbox = await this.mailboxes.findByEmail(c.senderEmail);
    const token = mailbox ? await this.mailboxes.token(mailbox) : null;
    if (!mailbox || !token) {
      await this.repo.endSendAttempt(d.id, "approved", `${c.senderEmail} isn't connected`);
      return "deferred";
    }

    const refusal = await this.recheck(d, c);
    if (refusal) {
      await this.repo.endSendAttempt(d.id, "cancelled", refusal);
      await this.audit.record({
        actor: null,
        action: "outreach.draft.cancel",
        entityType: "OutreachDraft",
        entityId: d.id,
        after: { reason: refusal },
      });
      return "cancelled";
    }

    try {
      // A previous attempt may have reached Gmail before failing: look for our Message-ID first.
      const earlier =
        d.sendAttempts > 0 ? await this.provider.findByMessageIdHeader(token, messageIdHeader) : null;
      if (earlier) {
        await this.repo.markSent(d.id, {
          sentAt: this.now(),
          gmailMessageId: earlier.messageId,
          gmailThreadId: earlier.threadId,
        });
        return "already_sent";
      }
      const view = await this.drafts.get(d.id);
      const raw = toGmailRaw(
        buildMessage({
          from: { email: c.senderEmail, name: c.senderName },
          to: { email: d.contactEmail, name: d.contactName },
          subject: view.subject,
          text: view.text,
          messageId: messageIdHeader,
          unsubscribeUrl: view.unsubscribeUrl,
          date: this.now(),
        }),
      );
      const sent = await this.provider.send(token, raw);
      await this.repo.markSent(d.id, {
        sentAt: this.now(),
        gmailMessageId: sent.messageId,
        gmailThreadId: sent.threadId,
      });
      await this.mailboxes.markSent(mailbox);
      await this.audit.record({
        actor: null,
        action: "outreach.draft.sent",
        entityType: "OutreachDraft",
        entityId: d.id,
        after: { from: c.senderEmail },
      });
      return "sent";
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof MailProviderError && e.kind === "permanent") {
        await this.repo.endSendAttempt(d.id, "failed", message);
        return "failed";
      }
      await this.mailboxes.recordFailure(mailbox, e);
      await this.repo.endSendAttempt(d.id, "approved", message);
      this.logger.warn(`Send of draft ${d.id} deferred: ${message}`);
      return "deferred";
    }
  }

  /** Super admin: a recipient complained. Suppresses the address and pauses the campaign (plan.md Task 5.5). */
  async recordComplaint(draftId: string, actor: string): Promise<void> {
    const d = await this.repo.findDraft(draftId);
    if (!d) throw new NotFoundError("Draft", draftId);
    if (!d.sentAt) throw new ConflictError("Only a sent email can receive a complaint");
    await this.repo.markComplained(d.id, this.now());
    await this.suppress(d.contactEmail, `Spam complaint (${d.companyName})`, actor);
    await this.pause(d.campaignId, "Spam complaint reported", actor);
    await this.audit.record({
      actor,
      action: "outreach.draft.complaint",
      entityType: "OutreachDraft",
      entityId: d.id,
    });
  }

  /** Pauses a campaign whose bounce rate is over the limit. Returns true when it paused it. */
  async pauseIfBouncing(campaignId: string): Promise<boolean> {
    const { bounce_pause_rate, bounce_pause_min_sent } = this.providers.config.outreach.gmail;
    const { sent, bounced } = await this.repo.sendStats(campaignId);
    if (sent < bounce_pause_min_sent || bounced / sent <= bounce_pause_rate) return false;
    await this.pause(
      campaignId,
      `Bounces reached ${((bounced / sent) * 100).toFixed(1)}% of ${sent} sent (limit ${bounce_pause_rate * 100}%)`,
      null,
    );
    return true;
  }

  async suppress(email: string, reason: string, actor: string | null): Promise<void> {
    try {
      await this.suppressions.create({ kind: "email", value: email, reason }, actor);
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e; // already on the list
    }
  }

  private async pause(campaignId: string, reason: string, actor: string | null): Promise<void> {
    const c = await this.repo.findCampaign(campaignId);
    if (!c || c.status === "paused") return;
    // A pause for bounces or a complaint also ends automatic mode: activating again never resumes it silently.
    await this.repo.updateCampaign(campaignId, {
      status: "paused",
      pausedReason: reason,
      mode: "approval",
      automaticSince: null,
      automaticBy: null,
    });
    const reverted = c.mode === "automatic" ? await this.repo.revertAutomaticApprovals(campaignId) : 0;
    await this.audit.record({
      actor,
      action: "outreach.campaign.auto_pause",
      entityType: "OutreachCampaign",
      entityId: campaignId,
      after: {
        reason,
        ...(c.mode === "automatic" ? { automaticEnded: true, draftsBackToQueue: reverted } : {}),
      },
    });
  }

  /** The eligibility rules again, right before sending. Returns the reason to cancel, or null. */
  private async recheck(d: Draft, c: Campaign): Promise<string | null> {
    if (d.unsubscribedAt) return "Unsubscribed";
    const { recontact_days } = (await this.projects.getConfig(c.projectSlug)).outreach;
    const matcher = await this.suppressions.matcher();
    const emailDomain = d.contactEmail.split("@")[1] ?? null;
    const [recent, replied, personalData] = await Promise.all([
      this.repo.emailedSince([d.contactEmail], new Date(this.now().getTime() - recontact_days * DAY), d.id),
      this.repo.everReplied([d.contactEmail]),
      d.companyId
        ? this.leads
            .getCompany(d.companyId)
            .then((co) => co.personalData)
            .catch(() => "generic_inboxes_only" as const)
        : Promise.resolve("full" as const),
    ]);
    const verdict = checkEligibility({
      email: d.contactEmail,
      personal: !!d.contactName,
      suppressedEmail: matcher.matches("email", d.contactEmail),
      suppressedDomain: matcher.domainSuppressed(emailDomain) || matcher.domainSuppressed(d.companyDomain),
      personalData,
      alreadyInCampaign: false,
      contactedRecently: recent.has(d.contactEmail),
      everReplied: replied.has(d.contactEmail),
      freshJobs: d.jobs.length,
    });
    return verdict.ok ? null : verdict.reason;
  }
}
