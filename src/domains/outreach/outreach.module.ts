import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "@core/config";
import { ConfigError } from "@core/error";
import { ComplianceModule } from "@domains/compliance";
import { JobsModule } from "@domains/jobs";
import { LeadsModule } from "@domains/leads";
import { ProjectsModule } from "@domains/projects";
import { FakeMailProvider } from "./adapters/fake-mail-provider.js";
import { GmailAdapter } from "./adapters/gmail.adapter.js";
import type { MailProvider } from "./adapters/mail-provider.port.js";
import { CampaignsController } from "./controllers/campaigns.controller.js";
import { DraftsController } from "./controllers/drafts.controller.js";
import { MailboxesController } from "./controllers/mailboxes.controller.js";
import { PublicLinksController } from "./controllers/public-links.controller.js";
import {
  PrismaMailboxRepository,
  PrismaOutreachRepository,
} from "./infrastructure/prisma-outreach.repository.js";
import {
  MAIL_PROVIDER,
  MAILBOX_REPOSITORY,
  OUTREACH_CLOCK,
  OUTREACH_DRAFTS_QUEUE,
  OUTREACH_REPOSITORY,
  OUTREACH_SEND_QUEUE,
  OUTREACH_SYNC_QUEUE,
} from "./outreach.tokens.js";
import { AutomaticService } from "./services/automatic.service.js";
import { CallsService } from "./services/calls.service.js";
import { CampaignsService } from "./services/campaigns.service.js";
import { DraftGenerationService } from "./services/draft-generation.service.js";
import { DraftsService } from "./services/drafts.service.js";
import { OutreachLinksService } from "./services/links.service.js";
import { MailboxesService } from "./services/mailboxes.service.js";
import {
  OutreachDraftsProcessor,
  OutreachSchedules,
  OutreachSendProcessor,
  OutreachSyncProcessor,
} from "./services/outreach.processors.js";
import { PublicLinksService } from "./services/public-links.service.js";
import { SendingService } from "./services/sending.service.js";
import { SummaryService } from "./services/summary.service.js";
import { SyncService } from "./services/sync.service.js";

/** Fake Gmail when GMAIL_FAKE=true (development, tests; refused in production), otherwise the Gmail API. */
const mailProvider = {
  provide: MAIL_PROVIDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): MailProvider =>
    config.get("GMAIL_FAKE", { infer: true })
      ? new FakeMailProvider()
      : new GmailAdapter(() => {
          const clientId = config.get("GOOGLE_CLIENT_ID", { infer: true });
          const clientSecret = config.get("GOOGLE_CLIENT_SECRET", { infer: true });
          if (!clientId || !clientSecret)
            throw new ConfigError(
              "Gmail needs the Google OAuth client (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)",
            );
          return { clientId, clientSecret };
        }),
};

const shared = [
  { provide: OUTREACH_REPOSITORY, useClass: PrismaOutreachRepository },
  { provide: MAILBOX_REPOSITORY, useClass: PrismaMailboxRepository },
  { provide: OUTREACH_CLOCK, useValue: () => new Date() },
  mailProvider,
  OutreachLinksService,
  CampaignsService,
  DraftsService,
  DraftGenerationService,
  CallsService,
  PublicLinksService,
  MailboxesService,
  SendingService,
  SyncService,
  AutomaticService,
  SummaryService,
];

/**
 * Bounded context: outreach. One-to-one B2B email to hiring contacts of fresh postings (Decisions 0013, 0016):
 * campaigns, drafts a person approves, sending through each sender's Gmail, replies and bounces, the call list,
 * the A/B test, and the public unsubscribe and media-kit links. Other contexts import only from ./index.ts.
 */
@Module({
  imports: [
    ProjectsModule,
    JobsModule,
    LeadsModule,
    ComplianceModule,
    BullModule.registerQueue(
      { name: OUTREACH_DRAFTS_QUEUE },
      { name: OUTREACH_SEND_QUEUE },
      { name: OUTREACH_SYNC_QUEUE },
    ),
  ],
  controllers: [CampaignsController, DraftsController, MailboxesController, PublicLinksController],
  providers: shared,
  exports: [...shared, BullModule], // BullModule: the worker module injects these queues for the ticks
})
export class OutreachModule {}

/** Worker-only part of outreach: draft generation, sending and sync jobs, and their repeatable ticks. */
@Module({
  imports: [OutreachModule],
  providers: [OutreachDraftsProcessor, OutreachSendProcessor, OutreachSyncProcessor, OutreachSchedules],
})
export class OutreachWorkerModule {}
