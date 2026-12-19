import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { MailProviderError, type MailProvider } from "../adapters/mail-provider.port.js";
import { addressOf, classifyIncoming, failedRecipient } from "../domain/incoming.js";
import {
  MAIL_PROVIDER,
  OUTREACH_CLOCK,
  OUTREACH_REPOSITORY,
  OUTREACH_SYNC_QUEUE,
} from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { MailboxesService } from "./mailboxes.service.js";
import { SendingService } from "./sending.service.js";

export const SYNC_TICK_JOB = "sync-tick";
export const SYNC_MAILBOX_JOB = "sync-mailbox";
export interface SyncJobData {
  mailboxId: string;
}

export interface SyncResult {
  read: number;
  replies: number;
  bounces: number;
  autoReplies: number;
  restarted: boolean;
}

/**
 * Reads what arrived in each connected mailbox since the last run (Gmail history, read-only scope). A person's answer
 * in the thread of a sent email marks it replied, which stops any further email to them. A delivery failure marks
 * it bounced and suppresses the address; a campaign over the bounce limit is paused. Out-of-office answers are ignored.
 * The reply itself stays in the sender's inbox to answer.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
    @InjectQueue(OUTREACH_SYNC_QUEUE) private readonly queue: Queue,
    private readonly mailboxes: MailboxesService,
    private readonly sending: SendingService,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** Worker tick: one sync job per connected mailbox (deduplicated while one is waiting). */
  async tick(): Promise<{ queued: number }> {
    const list = await this.mailboxes.connected();
    for (const m of list)
      await this.queue.add(SYNC_MAILBOX_JOB, { mailboxId: m.id } satisfies SyncJobData, {
        jobId: `sync-${m.id}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 100,
      });
    return { queued: list.length };
  }

  async sync(mailboxId: string): Promise<SyncResult> {
    const result: SyncResult = { read: 0, replies: 0, bounces: 0, autoReplies: 0, restarted: false };
    const m = await this.mailboxes.find(mailboxId);
    const token = await this.mailboxes.token(m);
    if (!token) return result;
    try {
      if (!m.historyId) {
        await this.mailboxes.markSynced(m, (await this.provider.profile(token)).historyId);
        return result;
      }
      const page = await this.provider.history(token, m.historyId);
      if (page.expired) {
        // Gmail keeps about a week of history. Start again from now; what arrived in the gap isn't read.
        this.logger.warn(`Gmail history for ${m.email} expired; continuing from now`);
        await this.mailboxes.markSynced(m, page.historyId);
        return { ...result, restarted: true };
      }
      for (const id of page.messageIds) {
        const msg = await this.provider.message(token, id);
        if (msg.labelIds.includes("SENT") || addressOf(msg.from) === m.email) continue;
        result.read++;
        const draft = await this.repo.findSentByThread(msg.threadId);
        const kind = classifyIncoming(msg);
        if (kind === "auto_reply") {
          if (draft) result.autoReplies++;
          continue;
        }
        if (!draft) continue; // not about our outreach
        if (kind === "bounce") {
          const failed = failedRecipient(msg.failedRecipients);
          if (failed && failed !== draft.contactEmail) continue;
          if (await this.repo.markBounced(draft.id, this.now())) {
            result.bounces++;
            await this.sending.suppress(draft.contactEmail, `Bounced (${draft.companyName})`, null);
            await this.audit.record({
              actor: null,
              action: "outreach.draft.bounced",
              entityType: "OutreachDraft",
              entityId: draft.id,
            });
            await this.sending.pauseIfBouncing(draft.campaignId);
          }
          continue;
        }
        if (await this.repo.markReplied(draft.id, this.now())) {
          result.replies++;
          await this.audit.record({
            actor: null,
            action: "outreach.draft.replied",
            entityType: "OutreachDraft",
            entityId: draft.id,
          });
        }
      }
      // Marking replied/bounced is idempotent, so a run that fails halfway is simply read again from the same place.
      await this.mailboxes.markSynced(m, page.historyId);
      return result;
    } catch (e) {
      await this.mailboxes.recordFailure(m, e);
      if (e instanceof MailProviderError && e.kind === "auth") return result;
      throw e; // retried with backoff
    }
  }
}
