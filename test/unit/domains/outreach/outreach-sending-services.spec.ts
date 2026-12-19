import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import type { ConfigService } from "@nestjs/config";
import type { OAuth2Client } from "google-auth-library";
import type { Request, Response } from "express";
import type { AuditService } from "@core/audit";
import type { Env, ProvidersConfigService } from "@core/config";
import { ConfigError, ConflictError, NotFoundError, ValidationError } from "@core/error";
import { PrismaLlmUsageLedger } from "@core/llm/llm-usage.ledger";
import type { PrismaService } from "@core/database";
import { SuppressionMatcher, type SuppressionsService } from "@domains/compliance";
import type { LeadsService } from "@domains/leads";
import type { ProjectConfig, ProjectsService } from "@domains/projects";
import { FakeMailProvider } from "@domains/outreach/adapters/fake-mail-provider";
import { GmailAdapter } from "@domains/outreach/adapters/gmail.adapter";
import { MailProviderError } from "@domains/outreach/adapters/mail-provider.port";
import { MailboxesController } from "@domains/outreach/controllers/mailboxes.controller";
import type { Campaign } from "@domains/outreach/domain/campaign";
import type { Draft, DraftView, Mailbox } from "@domains/outreach/domain/views";
import { TokenCipher } from "@domains/outreach/infrastructure/token-cipher";
import type {
  MailboxRepository,
  OutreachRepository,
} from "@domains/outreach/repositories/outreach.repository";
import type { CampaignsService } from "@domains/outreach/services/campaigns.service";
import type { AutomaticService } from "@domains/outreach/services/automatic.service";
import { DraftGenerationService } from "@domains/outreach/services/draft-generation.service";
import type { SummaryService } from "@domains/outreach/services/summary.service";
import type { DraftsService } from "@domains/outreach/services/drafts.service";
import { OutreachLinksService } from "@domains/outreach/services/links.service";
import { MAILBOX_STATE_COOKIE, MailboxesService } from "@domains/outreach/services/mailboxes.service";
import {
  AUTOMATIC_TICK_JOB,
  SUMMARY_TICK_JOB,
  OutreachDraftsProcessor,
  OutreachSchedules,
  OutreachSendProcessor,
  OutreachSyncProcessor,
} from "@domains/outreach/services/outreach.processors";
import { SEND_DRAFT_JOB, SEND_TICK_JOB, SendingService } from "@domains/outreach/services/sending.service";
import { SYNC_MAILBOX_JOB, SYNC_TICK_JOB, SyncService } from "@domains/outreach/services/sync.service";
import { makeProvidersConfig } from "../../../helpers/providers-config";

const NOW = new Date("2026-12-18T16:00:00Z"); // Friday 10:00 in Chicago
const KEY = Buffer.alloc(32, 7).toString("base64");

const env = (o: Partial<Record<string, unknown>> = {}) => {
  const c = mock<ConfigService<Env, true>>();
  const values: Record<string, unknown> = {
    APP_BASE_URL: "https://app.test",
    SESSION_SECRET: "s".repeat(48),
    NODE_ENV: "test",
    TOKEN_ENCRYPTION_KEY: KEY,
    ...o,
  };
  c.get.mockImplementation((k: string) => values[k]);
  return c;
};

const outreachCfg = {
  outreach: {
    senders: [{ email: "bstaley@warehousejobs.com", name: "Brian" }],
    postal_address: "1 Main St",
    recontact_days: 30,
    timezone: "America/Chicago",
  },
} as ProjectConfig;

const mailbox = (o: Partial<Mailbox> = {}): Mailbox => ({
  id: "m1",
  email: "bstaley@warehousejobs.com",
  status: "connected",
  scopes: [],
  historyId: "1000",
  connectedBy: "me",
  connectedAt: NOW,
  lastSentAt: null,
  lastSyncAt: null,
  lastSummaryDay: null,
  lastError: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
});

const campaign = (o: Partial<Campaign> = {}): Campaign =>
  ({
    id: "c1",
    projectSlug: "warehousejobs",
    name: "TX",
    senderEmail: "bstaley@warehousejobs.com",
    senderName: "Brian Staley, CEO",
    dailyCap: 25,
    sendDays: [1, 2, 3, 4, 5],
    sendStartHour: 9,
    sendEndHour: 16,
    status: "active",
    generation: null,
    ...o,
  }) as Campaign;

const draft = (o: Partial<Draft> = {}): Draft =>
  ({
    id: "d1",
    campaignId: "c1",
    companyId: null,
    companyName: "H-E-B",
    companyDomain: "heb.com",
    contactEmail: "jordan@heb.com",
    contactName: "Jordan",
    jobs: [{ id: "j1", title: "Picker", city: "Austin", state: "TX", postedOn: "2026-12-14", url: "u" }],
    status: "approved",
    messageIdHeader: null,
    sendAttempts: 0,
    unsubscribedAt: null,
    sentAt: null,
    ...o,
  }) as Draft;

describe("PrismaLlmUsageLedger", () => {
  it("sums the month's cost and records calls", async () => {
    const prisma = {
      llmUsage: {
        aggregate: jest
          .fn()
          .mockResolvedValueOnce({ _sum: { costUsd: 2.5 } })
          .mockResolvedValueOnce({ _sum: { costUsd: null } }),
        create: jest.fn(),
      },
    };
    const l = new PrismaLlmUsageLedger(prisma as unknown as PrismaService);
    expect(await l.spentSince(NOW)).toBe(2.5);
    expect(await l.spentSince(NOW)).toBe(0);
    await l.record({ purpose: "p", model: "m", inputTokens: 1, outputTokens: 2, costUsd: 0.1 });
    expect(prisma.llmUsage.create).toHaveBeenCalledWith({
      data: { purpose: "p", model: "m", inputTokens: 1, outputTokens: 2, costUsd: 0.1 },
    });
  });
});

describe("GmailAdapter", () => {
  const creds = () => ({ clientId: "cid", clientSecret: "sec" });
  const res = (status: number, body: unknown) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  let client: {
    generateAuthUrl: jest.Mock;
    getToken: jest.Mock;
    verifyIdToken: jest.Mock;
    setCredentials: jest.Mock;
    getAccessToken: jest.Mock;
  };
  let fetchImpl: jest.Mock;
  let g: GmailAdapter;

  beforeEach(() => {
    client = {
      generateAuthUrl: jest.fn().mockReturnValue("https://accounts.google.com/o/oauth2/auth?x"),
      getToken: jest.fn().mockResolvedValue({
        tokens: {
          refresh_token: "rt",
          id_token: "idt",
          scope: "openid https://www.googleapis.com/auth/gmail.send",
        },
      }),
      verifyIdToken: jest
        .fn()
        .mockResolvedValue({ getPayload: () => ({ email: "B@W.com", email_verified: true }) }),
      setCredentials: jest.fn(),
      getAccessToken: jest.fn().mockResolvedValue({ token: "at" }),
    };
    fetchImpl = jest.fn();
    g = new GmailAdapter(creds, fetchImpl, () => client as unknown as OAuth2Client);
  });

  it("asks for offline Gmail send + read-only access with PKCE", () => {
    expect(
      g.authorizationUrl({
        state: "s",
        codeChallenge: "c",
        loginHint: "b@w.com",
        redirectUri: "https://app/cb",
      }),
    ).toContain("accounts.google.com");
    expect(client.generateAuthUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        access_type: "offline",
        prompt: "consent",
        login_hint: "b@w.com",
        state: "s",
        code_challenge: "c",
        scope: expect.arrayContaining([
          "https://www.googleapis.com/auth/gmail.send",
          "https://www.googleapis.com/auth/gmail.readonly",
        ]),
      }),
    );
  });

  it("connects: refresh token, verified email, granted scopes", async () => {
    expect(await g.connect("code", "ver", "https://app/cb")).toEqual({
      email: "b@w.com",
      emailVerified: true,
      refreshToken: "rt",
      scopes: ["openid", "https://www.googleapis.com/auth/gmail.send"],
    });
    client.getToken.mockRejectedValueOnce(new Error("invalid_grant"));
    await expect(g.connect("c", "v", "r")).rejects.toMatchObject({ kind: "permanent" });
    client.getToken.mockResolvedValueOnce({ tokens: { id_token: "x" } });
    await expect(g.connect("c", "v", "r")).rejects.toThrow(/no refresh token/);
    client.getToken.mockResolvedValueOnce({ tokens: { refresh_token: "x" } });
    await expect(g.connect("c", "v", "r")).rejects.toThrow(/no ID token/);
    client.verifyIdToken.mockResolvedValueOnce({ getPayload: () => ({}) });
    await expect(g.connect("c", "v", "r")).rejects.toThrow(/no email/);
    client.getToken.mockResolvedValueOnce({ tokens: { refresh_token: "rt", id_token: "i" } });
    expect((await g.connect("c", "v", "r")).scopes).toEqual([]);
  });

  it("calls Gmail with a fresh access token and maps responses", async () => {
    fetchImpl
      .mockResolvedValueOnce(res(200, { emailAddress: "B@W.com", historyId: "5" }))
      .mockResolvedValueOnce(res(200, { id: "m", threadId: "t" }))
      .mockResolvedValueOnce(res(200, { messages: [{ id: "m", threadId: "t" }] }))
      .mockResolvedValueOnce(res(200, {}))
      .mockResolvedValueOnce(
        res(200, {
          id: "m",
          threadId: "t",
          labelIds: ["INBOX"],
          payload: {
            headers: [
              { name: "from", value: "j@heb.com" },
              { name: "X-Failed-Recipients", value: "a@b.co" },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(res(200, { id: "m2", threadId: "t2" }));
    expect(await g.profile("rt")).toEqual({ email: "b@w.com", historyId: "5" });
    expect(client.setCredentials).toHaveBeenCalledWith({ refresh_token: "rt" });
    expect(await g.send("rt", "raw")).toEqual({ messageId: "m", threadId: "t" });
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body as string)).toEqual({ raw: "raw" });
    expect(fetchImpl.mock.calls[1][1].headers.authorization).toBe("Bearer at");
    expect(await g.findByMessageIdHeader("rt", "x@w.com")).toEqual({ messageId: "m", threadId: "t" });
    expect(fetchImpl.mock.calls[2][0]).toContain("rfc822msgid%3Ax%40w.com");
    expect(await g.findByMessageIdHeader("rt", "y")).toBeNull();
    expect(await g.message("rt", "m")).toMatchObject({
      from: "j@heb.com",
      failedRecipients: "a@b.co",
      subject: null,
      labelIds: ["INBOX"],
    });
    expect(await g.message("rt", "m2")).toMatchObject({ labelIds: [], from: null });
  });

  it("reads history across pages, and restarts when it has expired", async () => {
    fetchImpl
      .mockResolvedValueOnce(
        res(200, {
          history: [{ messagesAdded: [{ message: { id: "a" } }] }],
          historyId: "10",
          nextPageToken: "p2",
        }),
      )
      .mockResolvedValueOnce(
        res(200, {
          history: [{ messagesAdded: [{ message: { id: "b" } }, { message: { id: "a" } }] }, {}],
          historyId: "11",
        }),
      )
      .mockResolvedValueOnce(res(404, "gone"))
      .mockResolvedValueOnce(res(200, { emailAddress: "b@w.com", historyId: "99" }))
      .mockResolvedValueOnce(res(200, {}));
    expect(await g.history("rt", "9")).toEqual({ expired: false, historyId: "11", messageIds: ["a", "b"] });
    expect(fetchImpl.mock.calls[1][0]).toContain("pageToken=p2");
    expect(await g.history("rt", "1")).toEqual({ expired: true, historyId: "99" });
    expect(await g.history("rt", "7")).toEqual({ expired: false, historyId: "7", messageIds: [] });
  });

  it.each([
    [401, "", "auth"],
    [403, "insufficientPermissions", "auth"],
    [403, "userRateLimitExceeded", "retry"],
    [429, "", "retry"],
    [503, "", "retry"],
    [400, "bad", "permanent"],
  ])("maps HTTP %s %s to %s", async (status, body, kind) => {
    fetchImpl.mockResolvedValueOnce(res(status, body));
    await expect(g.send("rt", "raw")).rejects.toMatchObject({ kind });
  });

  it("treats timeouts as retryable and a refused token as reconnect", async () => {
    fetchImpl.mockRejectedValueOnce(new Error("aborted"));
    await expect(g.send("rt", "raw")).rejects.toMatchObject({ kind: "retry" });
    client.getAccessToken.mockRejectedValueOnce(
      new Error("invalid_grant: Token has been expired or revoked."),
    );
    await expect(g.send("rt", "raw")).rejects.toMatchObject({ kind: "auth" });
    client.getAccessToken.mockRejectedValueOnce(new Error("ECONNRESET"));
    await expect(g.send("rt", "raw")).rejects.toMatchObject({ kind: "retry" });
    client.getAccessToken.mockResolvedValueOnce({ token: null });
    await expect(g.send("rt", "raw")).rejects.toMatchObject({ kind: "retry" });
  });

  it("revokes, treating an already-revoked token as done", async () => {
    fetchImpl
      .mockResolvedValueOnce(res(200, ""))
      .mockResolvedValueOnce(res(400, ""))
      .mockResolvedValueOnce(res(500, ""));
    await g.revoke("rt");
    expect(fetchImpl.mock.calls[0][1].body).toBe("token=rt");
    await g.revoke("rt");
    await expect(g.revoke("rt")).rejects.toMatchObject({ kind: "retry" });
  });

  it("builds its own Google client by default", () => {
    const real = new GmailAdapter(creds);
    expect(
      real.authorizationUrl({
        state: "s",
        codeChallenge: "c",
        loginHint: "b@w.com",
        redirectUri: "https://app/cb",
      }),
    ).toContain("accounts.google.com");
    expect(real.fake).toBe(false);
  });
});

describe("MailboxesService", () => {
  let repo: MockProxy<MailboxRepository>;
  let projects: MockProxy<ProjectsService>;
  let audit: MockProxy<AuditService>;
  let fake: FakeMailProvider;
  let svc: MailboxesService;
  const cipher = new TokenCipher(KEY);

  const build = (config = env()) =>
    new MailboxesService(repo, fake, projects, new OutreachLinksService(config), config, audit, () => NOW);

  beforeEach(() => {
    repo = mock<MailboxRepository>();
    projects = mock<ProjectsService>();
    audit = mock<AuditService>();
    fake = new FakeMailProvider();
    projects.list.mockResolvedValue([{ slug: "warehousejobs" }, { slug: "other" }] as never);
    projects.getConfig.mockResolvedValue(outreachCfg);
    repo.list.mockResolvedValue([mailbox(), mailbox({ id: "m9", email: "old@w.com" })]);
    repo.connect.mockImplementation((d) => Promise.resolve(mailbox({ email: d.email })));
    repo.update.mockImplementation((id, d) => Promise.resolve(mailbox({ id, ...(d as Partial<Mailbox>) })));
    repo.tokenOf.mockResolvedValue(cipher.encrypt("fake-refresh-bstaley@warehousejobs.com"));
    svc = build();
  });

  it("lists configured senders across projects with their mailbox", async () => {
    expect(await svc.senders()).toEqual([
      {
        email: "bstaley@warehousejobs.com",
        name: "Brian",
        projects: ["warehousejobs", "other"],
        mailbox: mailbox(),
      },
    ]);
  });

  const roundTrip = async (email = "bstaley@warehousejobs.com", admin = "me@w.com") => {
    const { url, cookie } = await svc.start(email, admin);
    const q = new URL(url).searchParams;
    return { cookie, q: { code: q.get("code") ?? "", state: q.get("state") ?? "" } };
  };

  it("connects a listed sender's own mailbox and stores the token encrypted", async () => {
    const { cookie, q } = await roundTrip("BStaley@warehousejobs.com");
    expect(await svc.callback(q, cookie, "me@w.com")).toEqual({
      ok: true,
      email: "bstaley@warehousejobs.com",
    });
    const stored = repo.connect.mock.calls[0][0];
    expect(stored.refreshTokenEncrypted).not.toContain("fake-refresh");
    expect(cipher.decrypt(stored.refreshTokenEncrypted)).toBe("fake-refresh-bstaley@warehousejobs.com");
    expect(stored).toMatchObject({ historyId: "1000", connectedBy: "me@w.com" });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "outreach.mailbox.connect" }),
    );
    expect(svc.redirectUri).toBe("https://app.test/api/v1/outreach/mailboxes/google/callback");
  });

  it("refuses unlisted senders, tampered or expired state, another admin, and the wrong Google account", async () => {
    await expect(svc.start("someone@gmail.com", "me")).rejects.toBeInstanceOf(ValidationError);
    const { cookie, q } = await roundTrip();
    expect(await svc.callback({ ...q, state: "other" }, cookie, "me@w.com")).toEqual({
      ok: false,
      error: "expired",
    });
    expect(await svc.callback(q, undefined, "me@w.com")).toEqual({ ok: false, error: "expired" });
    expect(await svc.callback(q, `${cookie}x`, "me@w.com")).toEqual({ ok: false, error: "expired" });
    expect(await svc.callback(q, cookie, "someone-else@w.com")).toEqual({ ok: false, error: "expired" });
    expect(await svc.callback({ state: q.state, error: "access_denied" }, cookie, "me@w.com")).toEqual({
      ok: false,
      error: "denied",
    });
    expect(await svc.callback({ state: q.state }, cookie, "me@w.com")).toEqual({
      ok: false,
      error: "failed",
    });
    expect(await svc.callback({ ...q, code: "fake:support@warehousejobs.com" }, cookie, "me@w.com")).toEqual({
      ok: false,
      error: "wrong_account",
    });
    const later = new MailboxesService(
      repo,
      fake,
      projects,
      new OutreachLinksService(env()),
      env(),
      audit,
      () => new Date(NOW.getTime() + 11 * 60_000),
    );
    expect(await later.callback(q, cookie, "me@w.com")).toEqual({ ok: false, error: "expired" });
    jest.spyOn(fake, "connect").mockRejectedValueOnce(new Error("google down"));
    expect(await svc.callback(q, cookie, "me@w.com")).toEqual({ ok: false, error: "failed" });
    expect(repo.connect).not.toHaveBeenCalled();
  });

  it("checks the granted scopes with real Gmail", async () => {
    const real = {
      ...fake,
      fake: false,
      authorizationUrl: fake.authorizationUrl.bind(fake),
      connect: jest.fn().mockResolvedValue({
        email: "bstaley@warehousejobs.com",
        emailVerified: true,
        refreshToken: "rt",
        scopes: ["openid"],
      }),
    };
    svc = new MailboxesService(
      repo,
      real as unknown as FakeMailProvider,
      projects,
      new OutreachLinksService(env()),
      env(),
      audit,
      () => NOW,
    );
    const { cookie, q } = await roundTrip();
    expect(await svc.callback(q, cookie, "me@w.com")).toEqual({ ok: false, error: "missing_permission" });
  });

  it("needs the encryption key in production, and uses a development key otherwise", async () => {
    svc = build(env({ TOKEN_ENCRYPTION_KEY: undefined, NODE_ENV: "production" }));
    await expect(svc.start("bstaley@warehousejobs.com", "me")).rejects.toBeInstanceOf(ConfigError);
    svc = build(env({ TOKEN_ENCRYPTION_KEY: undefined }));
    const { cookie, q } = await roundTrip();
    expect(await svc.callback(q, cookie, "me@w.com")).toMatchObject({ ok: true });
  });

  it("disconnects (revoking at Google), and sends a test email to the signed-in admin", async () => {
    repo.find.mockResolvedValue(mailbox());
    await svc.disconnect("m1", "me");
    expect(fake.revoked).toEqual(["fake-refresh-bstaley@warehousejobs.com"]);
    expect(repo.update).toHaveBeenCalledWith("m1", {
      status: "disconnected",
      refreshTokenEncrypted: null,
      lastError: null,
    });
    jest.spyOn(fake, "revoke").mockRejectedValueOnce(new Error("down"));
    await svc.disconnect("m1", "me"); // revoke failure doesn't block disconnecting
    expect(await svc.testSend("m1", "me@w.com")).toEqual({ to: "me@w.com" });
    const raw = Buffer.from(fake.sent[0]?.raw ?? "", "base64url").toString("utf8");
    expect(raw).toContain("To: <me@w.com>");
    expect(raw).not.toContain("List-Unsubscribe");
    repo.find.mockResolvedValue(null);
    await expect(svc.find("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("marks the mailbox for reconnecting when Google refuses the token or the key changed", async () => {
    repo.find.mockResolvedValue(mailbox());
    fake.failNext = new MailProviderError("revoked", "auth");
    await expect(svc.testSend("m1", "me@w.com")).rejects.toBeInstanceOf(ConflictError);
    expect(repo.update).toHaveBeenCalledWith("m1", { status: "needs_reconnect", lastError: "revoked" });
    fake.failNext = new Error("network");
    await expect(svc.testSend("m1", "me@w.com")).rejects.toThrow("network");
    expect(repo.update).toHaveBeenLastCalledWith("m1", { lastError: "network" });
    repo.tokenOf.mockResolvedValueOnce(new TokenCipher(Buffer.alloc(32, 9).toString("base64")).encrypt("x"));
    expect(await svc.token(mailbox())).toBeNull();
    expect(repo.update).toHaveBeenLastCalledWith(
      "m1",
      expect.objectContaining({ status: "needs_reconnect" }),
    );
    repo.tokenOf.mockResolvedValueOnce(null);
    await expect(svc.testSend("m1", "me@w.com")).rejects.toThrow(/isn't connected/);
  });

  it("records sends, syncs and lists connected mailboxes", async () => {
    await svc.markSent(mailbox());
    expect(repo.update).toHaveBeenCalledWith("m1", { lastSentAt: NOW, lastError: null });
    await svc.markSynced(mailbox(), "77");
    expect(repo.update).toHaveBeenCalledWith("m1", { historyId: "77", lastSyncAt: NOW, lastError: null });
    repo.list.mockResolvedValue([mailbox(), mailbox({ id: "m2", status: "disconnected" })]);
    expect((await svc.connected()).map((m) => m.id)).toEqual(["m1"]);
    repo.findByEmail.mockResolvedValue(null);
    expect(await svc.findByEmail("x")).toBeNull();
  });
});

describe("MailboxesController", () => {
  it("redirects to Google with a state cookie, and back to the app with the outcome", async () => {
    const svc = mock<MailboxesService>();
    const sendingSvc = mock<SendingService>();
    const ctrl = new MailboxesController(svc, sendingSvc, new OutreachLinksService(env()), env());
    const admin = { id: "a", email: "me@w.com", superAdmin: false, sessionId: "s", sessionExpiresAt: NOW };
    const res = { cookie: jest.fn(), redirect: jest.fn(), clearCookie: jest.fn() };
    svc.start.mockResolvedValue({ url: "https://google/x", cookie: "c" });
    await ctrl.connect({ email: "b@w.com" }, admin, res as unknown as Response);
    expect(res.cookie).toHaveBeenCalledWith(
      MAILBOX_STATE_COOKIE,
      "c",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/api/v1/outreach/mailboxes" }),
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "https://google/x");
    svc.callback
      .mockResolvedValueOnce({ ok: true, email: "b@w.com" })
      .mockResolvedValueOnce({ ok: false, error: "wrong_account" });
    const req = { cookies: { [MAILBOX_STATE_COOKIE]: "c" } } as unknown as Request;
    await ctrl.callback({ code: "x", state: "s" }, req, admin, res as unknown as Response);
    expect(svc.callback).toHaveBeenCalledWith({ code: "x", state: "s" }, "c", "me@w.com");
    expect(res.redirect).toHaveBeenLastCalledWith(
      302,
      "https://app.test/settings/mailboxes?connected=b%40w.com",
    );
    await ctrl.callback({ error: "access_denied" }, req, admin, res as unknown as Response);
    expect(res.redirect).toHaveBeenLastCalledWith(
      302,
      "https://app.test/settings/mailboxes?error=wrong_account",
    );
    svc.senders.mockResolvedValue([]);
    expect(await ctrl.list()).toMatchObject({ senders: [] });
    await ctrl.disconnect("m1", admin);
    await ctrl.test("m1", {}, admin);
    expect(svc.testSend).toHaveBeenCalledWith("m1", "me@w.com");
  });
});

describe("SendingService", () => {
  let repo: MockProxy<OutreachRepository>;
  let mailboxes: MockProxy<MailboxesService>;
  let drafts: MockProxy<DraftsService>;
  let suppressions: MockProxy<SuppressionsService>;
  let leads: MockProxy<LeadsService>;
  let projects: MockProxy<ProjectsService>;
  let audit: MockProxy<AuditService>;
  let queue: MockProxy<Queue>;
  let fake: FakeMailProvider;
  let providers: ProvidersConfigService;
  let svc: SendingService;
  let now: Date;

  const build = () =>
    new SendingService(
      repo,
      fake,
      queue,
      mailboxes,
      drafts,
      suppressions,
      leads,
      projects,
      providers,
      audit,
      () => now,
    );

  beforeEach(() => {
    now = NOW;
    repo = mock<OutreachRepository>();
    mailboxes = mock<MailboxesService>();
    drafts = mock<DraftsService>();
    suppressions = mock<SuppressionsService>();
    leads = mock<LeadsService>();
    projects = mock<ProjectsService>();
    audit = mock<AuditService>();
    queue = mock<Queue>();
    fake = new FakeMailProvider();
    providers = makeProvidersConfig((c) => (c.outreach.gmail.enabled = true));
    projects.getConfig.mockResolvedValue(outreachCfg);
    repo.activeCampaigns.mockResolvedValue([campaign()]);
    repo.findCampaign.mockResolvedValue(campaign());
    repo.findDraft.mockResolvedValue(draft());
    repo.claimForSending.mockResolvedValue(true);
    repo.nextApproved.mockResolvedValue(draft());
    repo.sentByCampaignSince.mockResolvedValue(0);
    repo.sentBySenderSince.mockResolvedValue(0);
    repo.emailedSince.mockResolvedValue(new Set());
    repo.everReplied.mockResolvedValue(new Set());
    repo.sendStats.mockResolvedValue({ sent: 0, bounced: 0 });
    mailboxes.findByEmail.mockResolvedValue(mailbox());
    mailboxes.token.mockResolvedValue("fake-refresh-bstaley@warehousejobs.com");
    suppressions.matcher.mockResolvedValue(new SuppressionMatcher([]));
    drafts.get.mockResolvedValue({
      subject: "Your Picker opening",
      text: "Hi\n\n--\nfooter",
      unsubscribeUrl: "https://app.test/api/v1/o/u/t",
    } as DraftView);
    svc = build();
  });

  it("does nothing while sending is off", async () => {
    providers = makeProvidersConfig();
    svc = build();
    expect(await svc.tick()).toEqual({ queued: 0, reason: "Sending is off (outreach.gmail.enabled)" });
    expect(await svc.send("d1")).toBe("deferred");
  });

  it("queues one draft per mailbox per tick inside the window, under the caps and the pacing", async () => {
    repo.activeCampaigns.mockResolvedValue([campaign(), campaign({ id: "c2" })]); // same sender
    expect(await svc.tick()).toEqual({ queued: 1 });
    expect(queue.add).toHaveBeenCalledWith(
      SEND_DRAFT_JOB,
      { draftId: "d1" },
      expect.objectContaining({ jobId: "send-d1", attempts: 1 }),
    );
    expect(repo.sentByCampaignSince).toHaveBeenCalledWith("c1", new Date("2026-12-18T06:00:00Z"));
  });

  it.each<[string, () => void]>([
    ["outside the window", () => (now = new Date("2026-12-18T23:00:00Z"))],
    [
      "mailbox not connected",
      () => mailboxes.findByEmail.mockResolvedValue(mailbox({ status: "needs_reconnect" })),
    ],
    ["no mailbox", () => mailboxes.findByEmail.mockResolvedValue(null)],
    [
      "sent less than a minute ago",
      () =>
        mailboxes.findByEmail.mockResolvedValue(mailbox({ lastSentAt: new Date(NOW.getTime() - 30_000) })),
    ],
    ["campaign's daily cap reached", () => repo.sentByCampaignSince.mockResolvedValue(25)],
    ["mailbox's daily cap reached", () => repo.sentBySenderSince.mockResolvedValue(400)],
    ["nothing approved", () => repo.nextApproved.mockResolvedValue(null)],
  ])("queues nothing when %s", async (_l, arrange) => {
    arrange();
    expect(await svc.tick()).toEqual({ queued: 0 });
  });

  it("sends with our Message-ID, the footer and one-click unsubscribe, and records it", async () => {
    expect(await svc.send("d1")).toBe("sent");
    expect(repo.claimForSending).toHaveBeenCalledWith("d1", "d1@warehousejobs.com");
    const raw = Buffer.from(fake.sent[0]?.raw ?? "", "base64url").toString("utf8");
    expect(raw).toContain('From: "Brian Staley, CEO" <bstaley@warehousejobs.com>');
    expect(raw).toContain('To: "Jordan" <jordan@heb.com>');
    expect(raw).toContain("Message-ID: <d1@warehousejobs.com>");
    expect(raw).toContain("List-Unsubscribe: <https://app.test/api/v1/o/u/t>");
    expect(repo.markSent).toHaveBeenCalledWith("d1", {
      sentAt: NOW,
      gmailMessageId: fake.sent[0]?.messageId,
      gmailThreadId: fake.sent[0]?.threadId,
    });
    expect(mailboxes.markSent).toHaveBeenCalled();
  });

  it("skips drafts it shouldn't touch and defers when it can't send now", async () => {
    repo.findDraft.mockResolvedValueOnce(null);
    expect(await svc.send("x")).toBe("skipped");
    repo.findDraft.mockResolvedValueOnce(draft({ status: "sent" }));
    expect(await svc.send("d1")).toBe("skipped");
    repo.findCampaign.mockResolvedValueOnce(null);
    expect(await svc.send("d1")).toBe("skipped");
    repo.claimForSending.mockResolvedValueOnce(false);
    expect(await svc.send("d1")).toBe("skipped"); // another worker has it
    repo.findDraft.mockResolvedValueOnce(draft({ status: "sending" }));
    repo.findCampaign.mockResolvedValueOnce(campaign({ status: "paused" }));
    expect(await svc.send("d1")).toBe("deferred");
    expect(repo.endSendAttempt).toHaveBeenCalledWith("d1", "approved", "Sending is paused");
    repo.findCampaign.mockResolvedValueOnce(campaign({ status: "paused" }));
    expect(await svc.send("d1")).toBe("deferred"); // approved draft of a paused campaign: left alone
    mailboxes.token.mockResolvedValueOnce(null);
    expect(await svc.send("d1")).toBe("deferred");
    expect(repo.endSendAttempt).toHaveBeenLastCalledWith(
      "d1",
      "approved",
      "bstaley@warehousejobs.com isn't connected",
    );
    mailboxes.findByEmail.mockResolvedValueOnce(null);
    expect(await svc.send("d1")).toBe("deferred");
  });

  it.each<[string, () => void, string]>([
    ["unsubscribed", () => repo.findDraft.mockResolvedValue(draft({ unsubscribedAt: NOW })), "Unsubscribed"],
    [
      "suppressed since approval",
      () =>
        suppressions.matcher.mockResolvedValue(
          new SuppressionMatcher([{ kind: "email", value: "jordan@heb.com" }]),
        ),
      "On the do-not-contact list",
    ],
    [
      "domain suppressed",
      () =>
        suppressions.matcher.mockResolvedValue(
          new SuppressionMatcher([{ kind: "domain", value: "heb.com" }]),
        ),
      "On the do-not-contact list",
    ],
    [
      "emailed by another campaign",
      () => repo.emailedSince.mockResolvedValue(new Set(["jordan@heb.com"])),
      "Emailed recently",
    ],
    [
      "replied elsewhere",
      () => repo.everReplied.mockResolvedValue(new Set(["jordan@heb.com"])),
      "Already replied",
    ],
    [
      "region generic-only",
      () => {
        repo.findDraft.mockResolvedValue(draft({ companyId: "co" }));
        leads.getCompany.mockResolvedValue({ personalData: "generic_inboxes_only" } as never);
      },
      "Region keeps generic inboxes only",
    ],
    [
      "company unreadable (fail closed)",
      () => {
        repo.findDraft.mockResolvedValue(draft({ companyId: "co" }));
        leads.getCompany.mockRejectedValue(new NotFoundError("Company", "co"));
      },
      "Region keeps generic inboxes only",
    ],
  ])("cancels instead of sending when %s", async (_l, arrange, reason) => {
    arrange();
    expect(await svc.send("d1")).toBe("cancelled");
    expect(repo.endSendAttempt).toHaveBeenCalledWith("d1", "cancelled", reason);
    expect(fake.sent).toHaveLength(0);
  });

  it("sends a system-approved draft only while the campaign is automatic", async () => {
    repo.findDraft.mockResolvedValue(draft({ reviewedBy: "system:automatic" }));
    expect(await svc.send("d1")).toBe("deferred");
    expect(repo.revertAutomaticApprovals).toHaveBeenCalledWith("c1");
    expect(fake.sent).toHaveLength(0);
    repo.findDraft.mockResolvedValue(draft({ status: "sending", reviewedBy: "system:automatic" }));
    expect(await svc.send("d1")).toBe("deferred");
    expect(repo.endSendAttempt).toHaveBeenCalledWith("d1", "approved", "Back in approval mode");
    repo.findCampaign.mockResolvedValue(campaign({ mode: "automatic" }));
    repo.findDraft.mockResolvedValue(draft({ reviewedBy: "system:automatic" }));
    expect(await svc.send("d1")).toBe("sent");
  });

  it("ends automatic mode when it pauses an automatic campaign", async () => {
    repo.findCampaign.mockResolvedValue(campaign({ mode: "automatic" }));
    repo.sendStats.mockResolvedValueOnce({ sent: 40, bounced: 3 });
    repo.revertAutomaticApprovals.mockResolvedValue(2);
    await svc.pauseIfBouncing("c1");
    expect(repo.revertAutomaticApprovals).toHaveBeenCalledWith("c1");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({ automaticEnded: true, draftsBackToQueue: 2 }),
      }),
    );
  });

  it("checks Gmail for an earlier attempt before sending again", async () => {
    await fake.send("rt", Buffer.from("Message-ID: <d1@warehousejobs.com>\r\n\r\nx").toString("base64url"));
    repo.findDraft.mockResolvedValue(
      draft({ status: "sending", sendAttempts: 1, messageIdHeader: "d1@warehousejobs.com" }),
    );
    expect(await svc.send("d1")).toBe("already_sent");
    expect(fake.sent).toHaveLength(1);
    expect(repo.claimForSending).not.toHaveBeenCalled();
    repo.findDraft.mockResolvedValue(
      draft({ status: "approved", sendAttempts: 1, messageIdHeader: "other@warehousejobs.com" }),
    );
    expect(await svc.send("d1")).toBe("sent");
    expect(fake.sent).toHaveLength(2);
  });

  it("fails permanently refused drafts and defers on auth or temporary errors", async () => {
    fake.failNext = new MailProviderError("bad recipient", "permanent");
    expect(await svc.send("d1")).toBe("failed");
    expect(repo.endSendAttempt).toHaveBeenLastCalledWith("d1", "failed", "bad recipient");
    fake.failNext = new MailProviderError("revoked", "auth");
    expect(await svc.send("d1")).toBe("deferred");
    expect(mailboxes.recordFailure).toHaveBeenCalled();
    expect(repo.endSendAttempt).toHaveBeenLastCalledWith("d1", "approved", "revoked");
    fake.failNext = new Error("socket");
    expect(await svc.send("d1")).toBe("deferred");
  });

  it("records complaints: suppress, pause, audit", async () => {
    repo.findDraft.mockResolvedValueOnce(draft({ sentAt: NOW }));
    await svc.recordComplaint("d1", "owner");
    expect(repo.markComplained).toHaveBeenCalledWith("d1", NOW);
    expect(suppressions.create).toHaveBeenCalledWith(
      { kind: "email", value: "jordan@heb.com", reason: "Spam complaint (H-E-B)" },
      "owner",
    );
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      status: "paused",
      pausedReason: "Spam complaint reported",
      mode: "approval",
      automaticSince: null,
      automaticBy: null,
    });
    repo.findDraft.mockResolvedValueOnce(draft());
    await expect(svc.recordComplaint("d1", "owner")).rejects.toBeInstanceOf(ConflictError);
    repo.findDraft.mockResolvedValueOnce(null);
    await expect(svc.recordComplaint("x", "owner")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("pauses a campaign over the bounce limit once, and ignores suppression conflicts", async () => {
    repo.sendStats.mockResolvedValueOnce({ sent: 10, bounced: 5 });
    expect(await svc.pauseIfBouncing("c1")).toBe(false);
    repo.sendStats.mockResolvedValueOnce({ sent: 40, bounced: 3 });
    expect(await svc.pauseIfBouncing("c1")).toBe(true);
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      status: "paused",
      pausedReason: "Bounces reached 7.5% of 40 sent (limit 5%)",
      mode: "approval",
      automaticSince: null,
      automaticBy: null,
    });
    repo.sendStats.mockResolvedValueOnce({ sent: 40, bounced: 3 });
    repo.findCampaign.mockResolvedValueOnce(campaign({ status: "paused" }));
    await svc.pauseIfBouncing("c1");
    expect(repo.updateCampaign).toHaveBeenCalledTimes(1);
    suppressions.create.mockRejectedValueOnce(new ConflictError("exists"));
    await svc.suppress("a@b.co", "r", null);
    suppressions.create.mockRejectedValueOnce(new Error("db"));
    await expect(svc.suppress("a@b.co", "r", null)).rejects.toThrow("db");
  });
});

describe("SyncService", () => {
  let repo: MockProxy<OutreachRepository>;
  let mailboxes: MockProxy<MailboxesService>;
  let sending: MockProxy<SendingService>;
  let queue: MockProxy<Queue>;
  let fake: FakeMailProvider;
  let svc: SyncService;
  const sent = draft({ id: "d1", status: "sent", sentAt: NOW, gmailThreadId: "t1" });

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    mailboxes = mock<MailboxesService>();
    sending = mock<SendingService>();
    queue = mock<Queue>();
    fake = new FakeMailProvider();
    svc = new SyncService(repo, fake, queue, mailboxes, sending, mock<AuditService>(), () => NOW);
    mailboxes.find.mockResolvedValue(mailbox({ historyId: "1000" }));
    mailboxes.token.mockResolvedValue("fake-refresh-bstaley@warehousejobs.com");
    repo.findSentByThread.mockImplementation((t) => Promise.resolve(t === "t1" ? sent : null));
    repo.markReplied.mockResolvedValue(true);
    repo.markBounced.mockResolvedValue(true);
  });

  it("queues one sync per connected mailbox", async () => {
    mailboxes.connected.mockResolvedValue([mailbox(), mailbox({ id: "m2" })]);
    expect(await svc.tick()).toEqual({ queued: 2 });
    expect(queue.add).toHaveBeenCalledWith(
      SYNC_MAILBOX_JOB,
      { mailboxId: "m2" },
      expect.objectContaining({ jobId: "sync-m2" }),
    );
  });

  it("marks replies, ignores out-of-office, our own sent mail and unrelated threads", async () => {
    fake.deliver({ threadId: "t1", from: "Jordan <jordan@heb.com>", subject: "Re: hi" });
    fake.deliver({ threadId: "t1", from: "jordan@heb.com", subject: "Out of office" });
    fake.deliver({ threadId: "t1", from: "bstaley@warehousejobs.com" });
    fake.deliver({ threadId: "t1", from: "x@y.z", labelIds: ["SENT"] });
    fake.deliver({ threadId: "tz", from: "x@y.z" });
    fake.deliver({ threadId: "tz", from: "x@y.z", subject: "Automatic reply" });
    const r = await svc.sync("m1");
    expect(r).toEqual({ read: 4, replies: 1, bounces: 0, autoReplies: 1, restarted: false });
    expect(repo.markReplied).toHaveBeenCalledWith("d1", NOW);
    expect(mailboxes.markSynced).toHaveBeenCalledWith(expect.anything(), "1006");
  });

  it("marks bounces, suppresses the address and checks the bounce limit", async () => {
    fake.deliver({
      threadId: "t1",
      from: "mailer-daemon@googlemail.com",
      failedRecipients: "jordan@heb.com",
    });
    fake.deliver({
      threadId: "t1",
      from: "mailer-daemon@googlemail.com",
      failedRecipients: "someone-else@heb.com",
    });
    expect(await svc.sync("m1")).toMatchObject({ bounces: 1 });
    expect(sending.suppress).toHaveBeenCalledWith("jordan@heb.com", "Bounced (H-E-B)", null);
    expect(sending.pauseIfBouncing).toHaveBeenCalledWith("c1");
    repo.markBounced.mockResolvedValue(false); // already marked
    fake.deliver({ threadId: "t1", from: "postmaster@heb.com" });
    expect(await svc.sync("m1")).toMatchObject({ bounces: 0 });
    repo.markReplied.mockResolvedValue(false);
    fake.deliver({ threadId: "t1", from: "jordan@heb.com" });
    expect(await svc.sync("m1")).toMatchObject({ replies: 0 });
  });

  it("starts from the current history id the first time, restarts when history expired, and stops without a token", async () => {
    mailboxes.find.mockResolvedValueOnce(mailbox({ historyId: null }));
    await svc.sync("m1");
    expect(mailboxes.markSynced).toHaveBeenCalledWith(expect.anything(), "1000");
    jest.spyOn(fake, "history").mockResolvedValueOnce({ expired: true, historyId: "5000" });
    expect(await svc.sync("m1")).toMatchObject({ restarted: true });
    expect(mailboxes.markSynced).toHaveBeenLastCalledWith(expect.anything(), "5000");
    mailboxes.token.mockResolvedValueOnce(null);
    expect(await svc.sync("m1")).toMatchObject({ read: 0 });
  });

  it("records failures: auth stops quietly, others are retried", async () => {
    fake.failNext = new MailProviderError("revoked", "auth");
    expect(await svc.sync("m1")).toMatchObject({ read: 0 });
    expect(mailboxes.recordFailure).toHaveBeenCalled();
    fake.failNext = new MailProviderError("busy", "retry");
    await expect(svc.sync("m1")).rejects.toThrow("busy");
  });
});

describe("DraftGenerationService", () => {
  let repo: MockProxy<OutreachRepository>;
  let queue: MockProxy<Queue>;
  let campaigns: MockProxy<CampaignsService>;
  let drafts: MockProxy<DraftsService>;
  let svc: DraftGenerationService;

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    queue = mock<Queue>();
    campaigns = mock<CampaignsService>();
    drafts = mock<DraftsService>();
    campaigns.find.mockResolvedValue(campaign());
    svc = new DraftGenerationService(repo, queue, campaigns, drafts, mock<AuditService>(), () => NOW);
  });

  it("queues one job and marks the campaign queued", async () => {
    await svc.request("c1", "me");
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", {
      generation: expect.objectContaining({ status: "queued", requestedBy: "me" }),
    });
    expect(queue.add).toHaveBeenCalledWith(
      "generate",
      { campaignId: "c1", actor: "me" },
      expect.objectContaining({ jobId: `generate-c1-${NOW.getTime()}` }),
    );
    expect(campaigns.get).toHaveBeenCalledWith("c1");
  });

  it("refuses inactive campaigns and a second request while one runs, but not a stuck one", async () => {
    campaigns.find.mockResolvedValueOnce(campaign({ status: "draft" }));
    await expect(svc.request("c1", "me")).rejects.toThrow(/Activate/);
    const running = {
      status: "running" as const,
      requestedBy: "me",
      requestedAt: NOW.toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    };
    campaigns.find.mockResolvedValueOnce(campaign({ generation: running }));
    await expect(svc.request("c1", "me")).rejects.toThrow(/already being created/);
    campaigns.find.mockResolvedValueOnce(
      campaign({ generation: { ...running, requestedAt: "2026-12-18T00:00:00Z" } }),
    );
    await svc.request("c1", "me");
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it("runs the generation and records the result or the error", async () => {
    const result = { created: 2, calls: 1, skipped: {}, paragraphFallbacks: 0, autoApproved: 0 };
    drafts.generate.mockResolvedValueOnce(result).mockRejectedValueOnce(new Error("db down"));
    await svc.run({ campaignId: "c1", actor: "me" });
    expect(repo.updateCampaign).toHaveBeenNthCalledWith(1, "c1", {
      generation: expect.objectContaining({ status: "running" }),
    });
    expect(repo.updateCampaign).toHaveBeenNthCalledWith(2, "c1", {
      generation: expect.objectContaining({ status: "done", result }),
    });
    campaigns.find.mockResolvedValueOnce(
      campaign({
        generation: {
          status: "queued",
          requestedBy: "x",
          requestedAt: NOW.toISOString(),
          finishedAt: null,
          result: null,
          error: null,
        },
      }),
    );
    await svc.run({ campaignId: "c1", actor: "me" });
    expect(repo.updateCampaign).toHaveBeenLastCalledWith("c1", {
      generation: expect.objectContaining({ status: "failed", error: "db down", requestedBy: "x" }),
    });
  });
});

describe("outreach processors and schedules", () => {
  it("route jobs by name and register the ticks", async () => {
    const generation = mock<DraftGenerationService>();
    const automatic = mock<AutomaticService>();
    const dp = new OutreachDraftsProcessor(generation, automatic);
    await dp.process({ name: "generate", data: { campaignId: "c1", actor: null } } as never);
    expect(generation.run).toHaveBeenCalledWith({ campaignId: "c1", actor: null });
    await dp.process({ name: AUTOMATIC_TICK_JOB, data: {} } as never);
    expect(automatic.tick).toHaveBeenCalled();

    const sending = mock<SendingService>();
    const summary = mock<SummaryService>();
    const sp = new OutreachSendProcessor(sending, summary);
    await sp.process({ name: SEND_TICK_JOB, data: {} } as never);
    await sp.process({ name: SEND_DRAFT_JOB, data: { draftId: "d1" } } as never);
    await sp.process({ name: SUMMARY_TICK_JOB, data: {} } as never);
    expect(await sp.process({ name: "other", data: {} } as never)).toBeUndefined();
    expect(sending.tick).toHaveBeenCalled();
    expect(sending.send).toHaveBeenCalledWith("d1");
    expect(summary.tick).toHaveBeenCalled();

    const sync = mock<SyncService>();
    const yp = new OutreachSyncProcessor(sync);
    await yp.process({ name: SYNC_TICK_JOB, data: {} } as never);
    await yp.process({ name: SYNC_MAILBOX_JOB, data: { mailboxId: "m1" } } as never);
    expect(await yp.process({ name: "other", data: {} } as never)).toBeUndefined();
    expect(sync.sync).toHaveBeenCalledWith("m1");

    const draftsQueue = mock<Queue>();
    const sendQueue = mock<Queue>();
    const syncQueue = mock<Queue>();
    await new OutreachSchedules(
      draftsQueue,
      sendQueue,
      syncQueue,
      makeProvidersConfig(),
    ).onApplicationBootstrap();
    const every = (q: MockProxy<Queue>, name: string) =>
      (q.upsertJobScheduler.mock.calls.find((c) => c[0] === name)?.[1] as { every: number } | undefined)
        ?.every;
    expect(every(sendQueue, SEND_TICK_JOB)).toBe(60_000);
    expect(every(sendQueue, SUMMARY_TICK_JOB)).toBe(900_000);
    expect(every(syncQueue, SYNC_TICK_JOB)).toBe(300_000);
    expect(every(draftsQueue, AUTOMATIC_TICK_JOB)).toBe(1_800_000);
  });
});
