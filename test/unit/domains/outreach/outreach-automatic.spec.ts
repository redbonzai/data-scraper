import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import type { AuditService } from "@core/audit";
import { ConflictError, ForbiddenError, ValidationError } from "@core/error";
import type { ProjectConfig, ProjectsService } from "@domains/projects";
import { FakeMailProvider } from "@domains/outreach/adapters/fake-mail-provider";
import { MailProviderError } from "@domains/outreach/adapters/mail-provider.port";
import {
  AUTOMATIC_REVIEWER,
  approvedByPerson,
  automaticReadiness,
  type ReadinessFacts,
} from "@domains/outreach/domain/automatic";
import type { Campaign } from "@domains/outreach/domain/campaign";
import { hasActivity, summaryText, type CampaignSummary } from "@domains/outreach/domain/summary";
import type { CampaignView, Mailbox } from "@domains/outreach/domain/views";
import type {
  MailboxRepository,
  OutreachRepository,
} from "@domains/outreach/repositories/outreach.repository";
import { AutomaticService } from "@domains/outreach/services/automatic.service";
import type { CampaignsService } from "@domains/outreach/services/campaigns.service";
import { DraftGenerationService } from "@domains/outreach/services/draft-generation.service";
import type { DraftsService } from "@domains/outreach/services/drafts.service";
import type { OutreachLinksService } from "@domains/outreach/services/links.service";
import type { MailboxesService, Sender } from "@domains/outreach/services/mailboxes.service";
import type { SendingService } from "@domains/outreach/services/sending.service";
import { SummaryService } from "@domains/outreach/services/summary.service";
import { makeProvidersConfig } from "../../../helpers/providers-config";

const NOW = new Date("2026-12-18T23:30:00Z"); // Friday 17:30 in Chicago

const campaign = (o: Partial<Campaign> = {}): Campaign =>
  ({
    id: "c1",
    name: "Texas",
    projectSlug: "warehousejobs",
    senderEmail: "bstaley@warehousejobs.com",
    status: "active",
    mode: "approval",
    abTestActive: true,
    generation: null,
    ...o,
  }) as Campaign;

const mailbox = (o: Partial<Mailbox> = {}): Mailbox =>
  ({
    id: "m1",
    email: "bstaley@warehousejobs.com",
    status: "connected",
    lastSummaryDay: null,
    ...o,
  }) as Mailbox;

describe("automatic-mode rules", () => {
  const facts = (o: Partial<ReadinessFacts> = {}): ReadinessFacts => ({
    status: "active",
    mode: "approval",
    personApprovedSends: 25,
    minApprovedSends: 25,
    stats: { sent: 40, bounced: 1, replied: 4, unsubscribed: 2 },
    bouncePauseRate: 0.05,
    sendingEnabled: true,
    mailboxConnected: true,
    ...o,
  });

  it("is ready with enough person-approved sends, and reports the rates", () => {
    expect(automaticReadiness(facts())).toEqual({
      ready: true,
      reasons: [],
      personApprovedSends: 25,
      minApprovedSends: 25,
      rates: { bounce: 0.025, reply: 0.1, unsubscribe: 0.05 },
      stats: { sent: 40, bounced: 1, replied: 4, unsubscribed: 2 },
    });
  });

  it("lists every reason it isn't ready", () => {
    const r = automaticReadiness(
      facts({
        mode: "automatic",
        status: "paused",
        personApprovedSends: 3,
        stats: { sent: 10, bounced: 2, replied: 0, unsubscribed: 0 },
        sendingEnabled: false,
        mailboxConnected: false,
      }),
    );
    expect(r.ready).toBe(false);
    expect(r.reasons).toEqual([
      "It is already in automatic mode",
      "Activate the campaign first",
      "It needs 25 emails approved by a person and sent; it has 3",
      "Bounces are 20.0% of sends, over the 5% limit",
      "Sending is switched off (outreach.gmail.enabled)",
      "The sender's mailbox isn't connected",
    ]);
    expect(
      automaticReadiness(facts({ stats: { sent: 0, bounced: 0, replied: 0, unsubscribed: 0 } })).rates,
    ).toEqual({ bounce: null, reply: null, unsubscribe: null });
  });

  it("tells a person's approval from the system's", () => {
    expect(approvedByPerson("owner@w.com")).toBe(true);
    expect(approvedByPerson(AUTOMATIC_REVIEWER)).toBe(false);
    expect(approvedByPerson(null)).toBe(false);
  });
});

describe("daily summary text", () => {
  const c = (o: Partial<CampaignSummary> = {}): CampaignSummary => ({
    name: "Texas",
    mode: "automatic",
    pending: 0,
    sent: 12,
    replied: 1,
    unsubscribed: 0,
    bounced: 1,
    variants: null,
    ...o,
  });

  it("totals the day and lists each campaign, with variants while the test runs", () => {
    const { subject, text } = summaryText({
      day: "2026-12-18",
      mailbox: "bstaley@warehousejobs.com",
      appUrl: "https://app.test",
      campaigns: [
        c({
          variants: {
            A: { sent: 6, replied: 0, unsubscribed: 0, bounced: 1 },
            B: { sent: 6, replied: 1, unsubscribed: 0, bounced: 0 },
          },
        }),
        c({ name: "Dallas", mode: "approval", sent: 3, replied: 2, bounced: 0, pending: 4 }),
      ],
    });
    expect(subject).toBe("Lead Engine today: 15 sent, 3 replies");
    expect(text).toContain("Outreach from bstaley@warehousejobs.com on 2026-12-18:");
    expect(text).toContain("Texas (automatic)\n  Today: 12 sent, 1 reply, 0 unsubscribed, 1 bounced");
    expect(text).toContain("  A, template only: 6 sent, 0 replies, 0 unsubscribed, 1 bounced");
    expect(text).toContain("  B, with personal paragraph: 6 sent, 1 reply, 0 unsubscribed, 0 bounced");
    expect(text).toContain("Dallas (you approve each email)");
    expect(text).toContain("  Waiting for your approval: 4");
    expect(text).toContain("https://app.test/outreach");
    expect(
      summaryText({ day: "d", mailbox: "m", appUrl: "a", campaigns: [c({ sent: 1, replied: 1 })] }).subject,
    ).toBe("Lead Engine today: 1 sent, 1 reply");
    expect(hasActivity({ sent: 0, replied: 0, unsubscribed: 0, bounced: 0 })).toBe(false);
    expect(hasActivity({ sent: 0, replied: 0, unsubscribed: 1, bounced: 0 })).toBe(true);
  });
});

describe("AutomaticService", () => {
  let repo: MockProxy<OutreachRepository>;
  let campaigns: MockProxy<CampaignsService>;
  let generation: MockProxy<DraftGenerationService>;
  let mailboxes: MockProxy<MailboxesService>;
  let sending: MockProxy<SendingService> & { enabled: boolean };
  let audit: MockProxy<AuditService>;
  let svc: AutomaticService;
  const owner = { email: "owner@w.com", superAdmin: true };

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    campaigns = mock<CampaignsService>();
    generation = mock<DraftGenerationService>();
    mailboxes = mock<MailboxesService>();
    sending = mock<SendingService>();
    Object.defineProperty(sending, "enabled", { value: true, writable: true });
    audit = mock<AuditService>();
    campaigns.find.mockResolvedValue(campaign());
    campaigns.get.mockResolvedValue(campaign() as CampaignView);
    repo.personApprovedSends.mockResolvedValue(30);
    repo.outcomeStats.mockResolvedValue({ sent: 30, bounced: 0, replied: 3, unsubscribed: 1 });
    mailboxes.findByEmail.mockResolvedValue(mailbox());
    svc = new AutomaticService(
      repo,
      campaigns,
      generation,
      mailboxes,
      sending,
      makeProvidersConfig(),
      audit,
      () => NOW,
    );
  });

  it("reports readiness from the campaign, its sends and the mailbox", async () => {
    expect(await svc.readiness("c1")).toMatchObject({
      ready: true,
      personApprovedSends: 30,
      minApprovedSends: 25,
      rates: { reply: 0.1 },
    });
    mailboxes.findByEmail.mockResolvedValueOnce(null);
    expect((await svc.readiness("c1")).reasons).toContain("The sender's mailbox isn't connected");
  });

  it("lets only a super admin switch on, and only when ready (checked again at the switch)", async () => {
    await expect(
      svc.setMode("c1", "automatic", { email: "ops@w.com", superAdmin: false }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    repo.personApprovedSends.mockResolvedValueOnce(10);
    await expect(svc.setMode("c1", "automatic", owner)).rejects.toBeInstanceOf(ValidationError);
    expect(repo.updateCampaign).not.toHaveBeenCalled();
    expect(await svc.setMode("c1", "automatic", owner)).toMatchObject({ draftsBackToQueue: 0 });
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      mode: "automatic",
      automaticSince: NOW,
      automaticBy: "owner@w.com",
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "outreach.campaign.automatic_on",
        after: expect.objectContaining({ rates: expect.anything() }),
      }),
    );
  });

  it("switches back to approval for any admin, returning unsent system approvals to the queue", async () => {
    campaigns.find.mockResolvedValue(campaign({ mode: "automatic" }));
    repo.revertAutomaticApprovals.mockResolvedValue(4);
    expect(await svc.setMode("c1", "approval", { email: "ops@w.com", superAdmin: false })).toMatchObject({
      draftsBackToQueue: 4,
    });
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      mode: "approval",
      automaticSince: null,
      automaticBy: null,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "outreach.campaign.automatic_off",
        after: { mode: "approval", draftsBackToQueue: 4 },
      }),
    );
    campaigns.find.mockResolvedValue(campaign());
    await expect(svc.setMode("c1", "approval", owner)).rejects.toBeInstanceOf(ConflictError);
  });

  it("queues drafting for automatic campaigns once per slot, and nothing while sending is off", async () => {
    repo.automaticCampaigns.mockResolvedValue([campaign({ id: "a" }), campaign({ id: "b" })]);
    generation.requestAutomatic.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await svc.tick()).toEqual({ queued: 1 });
    expect(generation.requestAutomatic).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      Math.floor(NOW.getTime() / 1_800_000),
    );
    sending.enabled = false;
    expect(await svc.tick()).toEqual({ queued: 0 });
  });
});

describe("DraftGenerationService.requestAutomatic", () => {
  it("queues one generation per slot, and skips while one runs", async () => {
    const repo = mock<OutreachRepository>();
    const queue = mock<Queue>();
    const svc = new DraftGenerationService(
      repo,
      queue,
      mock<CampaignsService>(),
      mock<DraftsService>(),
      mock<AuditService>(),
      () => NOW,
    );
    expect(await svc.requestAutomatic(campaign(), 7)).toBe(true);
    expect(queue.add).toHaveBeenCalledWith(
      "generate",
      { campaignId: "c1", actor: AUTOMATIC_REVIEWER },
      expect.objectContaining({ jobId: "auto-generate-c1-7" }),
    );
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      generation: expect.objectContaining({ status: "queued", requestedBy: AUTOMATIC_REVIEWER }),
    });
    const running = {
      status: "running" as const,
      requestedBy: "x",
      requestedAt: NOW.toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    };
    expect(await svc.requestAutomatic(campaign({ generation: running }), 8)).toBe(false);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe("SummaryService", () => {
  let repo: MockProxy<OutreachRepository>;
  let mailboxRepo: MockProxy<MailboxRepository>;
  let mailboxes: MockProxy<MailboxesService>;
  let sending: MockProxy<SendingService> & { enabled: boolean };
  let projects: MockProxy<ProjectsService>;
  let links: MockProxy<OutreachLinksService>;
  let fake: FakeMailProvider;
  let now: Date;
  let svc: SummaryService;
  const sender = (o: Partial<Sender> = {}): Sender => ({
    email: "bstaley@warehousejobs.com",
    name: "Brian",
    projects: ["warehousejobs"],
    mailbox: mailbox(),
    ...o,
  });

  beforeEach(() => {
    now = NOW;
    repo = mock<OutreachRepository>();
    mailboxRepo = mock<MailboxRepository>();
    mailboxes = mock<MailboxesService>();
    sending = mock<SendingService>();
    Object.defineProperty(sending, "enabled", { value: true, writable: true });
    projects = mock<ProjectsService>();
    links = mock<OutreachLinksService>();
    fake = new FakeMailProvider();
    projects.getConfig.mockResolvedValue({ outreach: { timezone: "America/Chicago" } } as ProjectConfig);
    mailboxes.senders.mockResolvedValue([sender()]);
    mailboxes.token.mockResolvedValue("fake-refresh-bstaley@warehousejobs.com");
    mailboxRepo.claimSummary.mockResolvedValue(true);
    links.appUrl.mockReturnValue("https://app.test");
    repo.campaignsOfSender.mockResolvedValue([
      campaign(),
      campaign({ id: "c2", name: "Old", status: "paused" }),
    ]);
    repo.dayStats.mockResolvedValue([
      { campaignId: "c1", variant: "A", sent: 5, replied: 0, unsubscribed: 0, bounced: 0 },
      { campaignId: "c1", variant: "B", sent: 5, replied: 1, unsubscribed: 0, bounced: 0 },
    ]);
    repo.countsFor.mockResolvedValue({ pending: 2 } as never);
    svc = new SummaryService(
      repo,
      mailboxRepo,
      fake,
      mailboxes,
      sending,
      projects,
      links,
      makeProvidersConfig(),
      mock<AuditService>(),
      () => now,
    );
  });

  it("sends the day's numbers from the mailbox to itself after the summary hour, once", async () => {
    expect(await svc.tick()).toEqual({ sent: 1 });
    expect(mailboxRepo.claimSummary).toHaveBeenCalledWith("m1", "2026-12-18");
    expect(repo.dayStats).toHaveBeenCalledWith(["c1", "c2"], new Date("2026-12-18T06:00:00Z"));
    const raw = Buffer.from(fake.sent[0]?.raw ?? "", "base64url").toString("utf8");
    expect(raw).toContain('From: "Lead Engine" <bstaley@warehousejobs.com>');
    expect(raw).toContain("To: <bstaley@warehousejobs.com>");
    expect(raw).toContain("Subject: Lead Engine today: 10 sent, 1 reply");
    const body = Buffer.from(raw.split("\r\n\r\n")[1]?.replace(/\r\n/g, "") ?? "", "base64").toString("utf8");
    expect(body).toContain("B, with personal paragraph: 5 sent, 1 reply");
    expect(body).toContain("Waiting for your approval: 2");
    expect(body).not.toContain("Old (");
    mailboxRepo.claimSummary.mockResolvedValue(false); // another worker already sent it
    expect(await svc.tick()).toEqual({ sent: 0 });
  });

  it.each<[string, () => void]>([
    ["sending is off", () => (sending.enabled = false)],
    ["before the summary hour", () => (now = new Date("2026-12-18T20:00:00Z"))],
    [
      "already sent today",
      () =>
        mailboxes.senders.mockResolvedValue([sender({ mailbox: mailbox({ lastSummaryDay: "2026-12-18" }) })]),
    ],
    ["no activity today", () => repo.dayStats.mockResolvedValue([])],
    [
      "mailbox not connected",
      () =>
        mailboxes.senders.mockResolvedValue([sender({ mailbox: mailbox({ status: "needs_reconnect" }) })]),
    ],
    ["no mailbox", () => mailboxes.senders.mockResolvedValue([sender({ mailbox: null })])],
    ["no project", () => mailboxes.senders.mockResolvedValue([sender({ projects: [] })])],
    ["token unreadable", () => mailboxes.token.mockResolvedValue(null)],
  ])("sends nothing when %s", async (_l, arrange) => {
    arrange();
    expect(await svc.tick()).toEqual({ sent: 0 });
    expect(fake.sent).toHaveLength(0);
  });

  it("records a failed send on the mailbox and doesn't retry today", async () => {
    fake.failNext = new MailProviderError("revoked", "auth");
    expect(await svc.tick()).toEqual({ sent: 0 });
    expect(mailboxes.recordFailure).toHaveBeenCalled();
  });
});
