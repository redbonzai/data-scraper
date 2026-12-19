import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { AuditService } from "@core/audit";
import { ProvidersConfigService } from "@core/config";
import { ProjectsService } from "@domains/projects";
import type { MailProvider } from "../adapters/mail-provider.port.js";
import { buildMessage, domainOf, toGmailRaw } from "../domain/message.js";
import { localTime, startOfLocalDay } from "../domain/schedule.js";
import { hasActivity, summaryText, type CampaignSummary, type SummaryLine } from "../domain/summary.js";
import type { Mailbox } from "../domain/views.js";
import {
  MAIL_PROVIDER,
  MAILBOX_REPOSITORY,
  OUTREACH_CLOCK,
  OUTREACH_REPOSITORY,
} from "../outreach.tokens.js";
import { MailboxRepository, OutreachRepository } from "../repositories/outreach.repository.js";
import { OutreachLinksService } from "./links.service.js";
import { MailboxesService } from "./mailboxes.service.js";
import { SendingService } from "./sending.service.js";

const zero = (): SummaryLine => ({ sent: 0, replied: 0, unsubscribed: 0, bounced: 0 });

/**
 * Once a day, after `daily_summary_hour` in the project's time zone, each connected sender gets an email from their
 * own mailbox to their own mailbox with the day's numbers per campaign (and per A/B variant while the test runs).
 * Only on days with activity. The day is claimed in the database first, so several workers send it once.
 */
@Injectable()
export class SummaryService {
  private readonly logger = new Logger(SummaryService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    @Inject(MAILBOX_REPOSITORY) private readonly mailboxRepo: MailboxRepository,
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
    private readonly mailboxes: MailboxesService,
    private readonly sending: SendingService,
    private readonly projects: ProjectsService,
    private readonly links: OutreachLinksService,
    private readonly providers: ProvidersConfigService,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async tick(): Promise<{ sent: number }> {
    if (!this.sending.enabled) return { sent: 0 };
    const senders = await this.mailboxes.senders();
    let sent = 0;
    for (const s of senders) {
      if (s.mailbox?.status !== "connected" || !s.projects[0]) continue;
      if (await this.sendFor(s.mailbox, (await this.projects.getConfig(s.projects[0])).outreach.timezone))
        sent++;
    }
    return { sent };
  }

  /** Sends today's summary for one mailbox if it is due and there was activity. Returns true when sent. */
  async sendFor(m: Mailbox, timezone: string): Promise<boolean> {
    const now = this.now();
    const local = localTime(now, timezone);
    if (
      local.hour < this.providers.config.outreach.gmail.daily_summary_hour ||
      m.lastSummaryDay === local.day
    )
      return false;
    const campaigns = await this.build(m.email, startOfLocalDay(now, timezone));
    if (!campaigns.some(hasActivity)) return false;
    if (!(await this.mailboxRepo.claimSummary(m.id, local.day))) return false;
    const token = await this.mailboxes.token(m);
    if (!token) return false;
    const { subject, text } = summaryText({
      day: local.day,
      mailbox: m.email,
      appUrl: this.links.appUrl(""),
      campaigns,
    });
    try {
      await this.provider.send(
        token,
        toGmailRaw(
          buildMessage({
            from: { email: m.email, name: "Lead Engine" },
            to: { email: m.email, name: null },
            subject,
            text,
            messageId: `summary-${local.day}-${randomBytes(6).toString("hex")}@${domainOf(m.email)}`,
            unsubscribeUrl: null,
            date: now,
          }),
        ),
      );
    } catch (e) {
      // Today's summary is skipped rather than retried: the numbers are in the app either way.
      this.logger.warn(`Daily summary for ${m.email} failed: ${e instanceof Error ? e.message : String(e)}`);
      await this.mailboxes.recordFailure(m, e);
      return false;
    }
    await this.audit.record({
      actor: null,
      action: "outreach.mailbox.daily_summary",
      entityType: "OutreachMailbox",
      entityId: m.id,
      after: { day: local.day },
    });
    return true;
  }

  private async build(senderEmail: string, since: Date): Promise<CampaignSummary[]> {
    const campaigns = await this.repo.campaignsOfSender(senderEmail);
    const rows = await this.repo.dayStats(
      campaigns.map((c) => c.id),
      since,
    );
    const out: CampaignSummary[] = [];
    for (const c of campaigns) {
      const A = zero();
      const B = zero();
      for (const r of rows.filter((x) => x.campaignId === c.id)) {
        const v = r.variant === "A" ? A : B;
        v.sent += r.sent;
        v.replied += r.replied;
        v.unsubscribed += r.unsubscribed;
        v.bounced += r.bounced;
      }
      const total = {
        sent: A.sent + B.sent,
        replied: A.replied + B.replied,
        unsubscribed: A.unsubscribed + B.unsubscribed,
        bounced: A.bounced + B.bounced,
      };
      if (!hasActivity(total) && c.status !== "active") continue;
      out.push({
        name: c.name,
        mode: c.mode,
        pending: (await this.repo.countsFor(c.id)).pending,
        ...total,
        variants: c.abTestActive ? { A, B } : null,
      });
    }
    return out;
  }
}
