import { mock, type MockProxy } from "jest-mock-extended";
import type { ConfigService } from "@nestjs/config";
import type { Response } from "express";
import type { AuditService } from "@core/audit";
import type { Env } from "@core/config";
import { ConfigError, ConflictError, NotFoundError, ValidationError } from "@core/error";
import type { LlmClient } from "@core/llm";
import { SuppressionMatcher, type SuppressionsService } from "@domains/compliance";
import type { JobPostingsService, JobPostingView } from "@domains/jobs";
import type { LeadsService } from "@domains/leads";
import type { ProjectConfig, ProjectsService } from "@domains/projects";
import { CampaignsController } from "@domains/outreach/controllers/campaigns.controller";
import { DraftsController } from "@domains/outreach/controllers/drafts.controller";
import { PublicLinksController } from "@domains/outreach/controllers/public-links.controller";
import { variantFor } from "@domains/outreach/domain/ab-test";
import type { Campaign } from "@domains/outreach/domain/campaign";
import type { Call, Draft, NewDraft } from "@domains/outreach/domain/views";
import type { OutreachRepository } from "@domains/outreach/repositories/outreach.repository";
import { CallsService } from "@domains/outreach/services/calls.service";
import { CampaignsService } from "@domains/outreach/services/campaigns.service";
import type { AutomaticService } from "@domains/outreach/services/automatic.service";
import type { DraftGenerationService } from "@domains/outreach/services/draft-generation.service";
import { DraftsService } from "@domains/outreach/services/drafts.service";
import type { SendingService } from "@domains/outreach/services/sending.service";
import { OutreachLinksService } from "@domains/outreach/services/links.service";
import { PublicLinksService } from "@domains/outreach/services/public-links.service";

const NOW = new Date("2026-12-15T15:00:00Z");
const admin = {
  id: "a1",
  email: "bstaley@warehousejobs.com",
  superAdmin: true,
  sessionId: "s",
  sessionExpiresAt: NOW,
};

const outreachCfg = (o: Partial<ProjectConfig["outreach"]> = {}) =>
  ({
    outreach: {
      senders: [{ email: "bstaley@warehousejobs.com", name: "Brian Staley, CEO" }],
      postal_address: "1 Main St, Austin, TX 78701",
      recontact_days: 30,
      ...o,
    },
  }) as ProjectConfig;

const campaign = (o: Partial<Campaign> = {}): Campaign => ({
  id: "c0000000-0000-4000-8000-000000000001",
  projectSlug: "warehousejobs",
  name: "Texas DCs",
  senderEmail: "bstaley@warehousejobs.com",
  senderName: "Brian Staley, CEO",
  subjectTemplate: "{{job_title}} at {{company}}",
  bodyTemplate:
    "Hi {{first_name}},\n\n{{personal_paragraph}}\n\nMedia kit: {{media_kit_link}}\n\n{{sender_name}}",
  salesCopy: "Reach 40,000 warehouse workers in Texas. Posts go live the same day.",
  mediaKitUrl: "https://warehousejobs.com/media-kit",
  dailyCap: 25,
  sendDays: [1, 2, 3, 4, 5],
  sendStartHour: 9,
  sendEndHour: 16,
  mode: "approval",
  status: "active",
  abTestActive: true,
  abWinner: null,
  pausedReason: null,
  automaticSince: null,
  automaticBy: null,
  generation: null,
  createdBy: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
});

const counts = {
  pending: 0,
  approved: 0,
  rejected: 0,
  sending: 0,
  sent: 0,
  failed: 0,
  cancelled: 0,
  replied: 0,
  bounced: 0,
  unsubscribed: 0,
  clicked: 0,
  calls: 0,
  callsDone: 0,
};

const links = () => {
  const config = mock<ConfigService<Env, true>>();
  config.get.mockImplementation(
    (k: string) =>
      ({ SESSION_SECRET: "x".repeat(48), APP_BASE_URL: "https://app.test/", NODE_ENV: "test" })[k],
  );
  return new OutreachLinksService(config);
};

describe("OutreachLinksService", () => {
  it("builds public links under the app address and verifies them", () => {
    const l = links();
    const u = l.unsubscribeUrl("d1");
    expect(u).toMatch(/^https:\/\/app\.test\/api\/v1\/o\/u\/d1\./);
    expect(l.mediaKitLink("d1")).toMatch(/^https:\/\/app\.test\/api\/v1\/o\/m\/d1\./);
    expect(l.verify("unsubscribe", u.split("/").at(-1)!)).toBe("d1");
  });

  it("uses a development secret outside production and refuses to run without one in production", () => {
    const config = mock<ConfigService<Env, true>>();
    const env: Record<string, string | undefined> = { APP_BASE_URL: "http://x", NODE_ENV: "development" };
    config.get.mockImplementation((k: string) => env[k]);
    const l = new OutreachLinksService(config);
    expect(l.verify("media-kit", l.mediaKitLink("d").split("/").at(-1)!)).toBe("d");
    env.NODE_ENV = "production";
    expect(() => l.unsubscribeUrl("d")).toThrow(ConfigError);
  });
});

describe("CampaignsService", () => {
  let repo: MockProxy<OutreachRepository>;
  let projects: MockProxy<ProjectsService>;
  let audit: MockProxy<AuditService>;
  let svc: CampaignsService;
  const input = () => {
    const {
      id: _i,
      projectSlug: _p,
      senderName: _s,
      mode: _m,
      status: _st,
      abTestActive: _a,
      abWinner: _w,
      pausedReason: _pr,
      generation: _g,
      automaticSince: _as,
      automaticBy: _ab,
      createdBy: _c,
      createdAt: _ca,
      updatedAt: _u,
      ...rest
    } = campaign();
    return rest;
  };

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    projects = mock<ProjectsService>();
    audit = mock<AuditService>();
    projects.getConfig.mockResolvedValue(outreachCfg());
    repo.findCampaign.mockResolvedValue(campaign({ status: "draft" }));
    repo.createCampaign.mockResolvedValue(campaign({ status: "draft" }));
    repo.updateCampaign.mockImplementation((_id, d) => Promise.resolve(campaign(d as Partial<Campaign>)));
    repo.countsFor.mockResolvedValue(counts);
    svc = new CampaignsService(repo, projects, audit);
  });

  it("creates a campaign with the sender's display name and audits it", async () => {
    repo.findCampaignByName.mockResolvedValue(null);
    await svc.create("warehousejobs", input(), "me");
    expect(repo.createCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        senderName: "Brian Staley, CEO",
        projectSlug: "warehousejobs",
        createdBy: "me",
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "outreach.campaign.create" }),
    );
  });

  it("refuses duplicate names, unknown senders, unknown merge fields and bad send windows", async () => {
    repo.findCampaignByName.mockResolvedValue(campaign());
    await expect(svc.create("warehousejobs", input(), null)).rejects.toThrow(ConflictError);
    await expect(
      svc.create("warehousejobs", { ...input(), senderEmail: "someone@gmail.com" }, null),
    ).rejects.toThrow(/Sender must be one of/);
    await expect(
      svc.create("warehousejobs", { ...input(), bodyTemplate: "Hi {{frist_name}}" }, null),
    ).rejects.toThrow(/\{\{frist_name\}\}/);
    await expect(
      svc.create("warehousejobs", { ...input(), sendStartHour: 16, sendEndHour: 9 }, null),
    ).rejects.toThrow(/send window/);
    await expect(svc.create("warehousejobs", { ...input(), sendDays: [] }, null)).rejects.toThrow(/send day/);
    projects.getConfig.mockResolvedValue(outreachCfg({ senders: [] }));
    await expect(svc.create("warehousejobs", input(), null)).rejects.toThrow(/none configured/);
  });

  it("updates, refusing a name another campaign has", async () => {
    repo.findCampaignByName.mockResolvedValue(campaign({ id: "other" }));
    await expect(svc.update("c1", { name: "Taken" }, null)).rejects.toThrow(ConflictError);
    await svc.update("c1", { dailyCap: 10 }, "me");
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", { dailyCap: 10, senderName: "Brian Staley, CEO" });
  });

  it("will not activate without the postal address, and pauses freely", async () => {
    projects.getConfig.mockResolvedValue(outreachCfg({ postal_address: " " }));
    await expect(svc.setStatus("c1", "active", null)).rejects.toThrow(ValidationError);
    await svc.setStatus("c1", "paused", null);
    expect(repo.updateCampaign).toHaveBeenLastCalledWith("c1", { status: "paused", pausedReason: null });
    projects.getConfig.mockResolvedValue(outreachCfg());
    await svc.setStatus("c1", "active", "me");
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "outreach.campaign.activate" }),
    );
  });

  it("reports results and ends the A/B test", async () => {
    const z = { drafts: 0, approved: 0, sent: 0, replied: 0, clicked: 0, unsubscribed: 0, bounced: 0 };
    repo.variantStats.mockResolvedValue({ A: z, B: z });
    expect(await svc.results("c1")).toMatchObject({
      abTestActive: true,
      abWinner: null,
      replyRateDifference: null,
    });
    await svc.endAbTest("c1", "B", "me");
    expect(repo.updateCampaign).toHaveBeenCalledWith("c1", { abTestActive: false, abWinner: "B" });
  });

  it("throws NotFound for a missing campaign and lists by project", async () => {
    repo.findCampaign.mockResolvedValue(null);
    await expect(svc.get("nope")).rejects.toThrow(NotFoundError);
    repo.listCampaigns.mockResolvedValue([]);
    expect(await svc.list("warehousejobs")).toEqual([]);
  });
});

const posting = (
  o: Partial<JobPostingView> & {
    contact?: Partial<NonNullable<JobPostingView["hiringContact"]>> | null;
  } = {},
): JobPostingView => {
  const { contact, ...rest } = o;
  return {
    id: crypto.randomUUID(),
    title: "Warehouse Associate",
    companyName: "H-E-B",
    companyDomain: "heb.com",
    companyId: "co1",
    city: "Austin",
    state: "TX",
    postedOn: "2026-12-14",
    url: "https://careers.heb.com/job/1",
    excerpt: "Day shift, 40 hours.",
    hiringContact:
      contact === null
        ? null
        : {
            status: "found",
            source: "enrichment",
            name: "Jordan Reyes",
            title: "Recruiter",
            email: "Jordan.Reyes@heb.com",
            phone: null,
            companyId: "co1",
            contactId: "p1",
            ...contact,
          },
    ...rest,
  } as unknown as JobPostingView;
};

describe("DraftsService", () => {
  let repo: MockProxy<OutreachRepository>;
  let campaigns: MockProxy<CampaignsService>;
  let jobs: MockProxy<JobPostingsService>;
  let leads: MockProxy<LeadsService>;
  let suppressions: MockProxy<SuppressionsService>;
  let projects: MockProxy<ProjectsService>;
  let llm: MockProxy<LlmClient> & { enabled: boolean };
  let audit: MockProxy<AuditService>;
  let svc: DraftsService;
  let created: NewDraft[];
  let postings: JobPostingView[];

  const build = () =>
    new DraftsService(repo, campaigns, jobs, leads, suppressions, projects, links(), llm, audit, () => NOW);

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    campaigns = mock<CampaignsService>();
    jobs = mock<JobPostingsService>();
    leads = mock<LeadsService>();
    suppressions = mock<SuppressionsService>();
    projects = mock<ProjectsService>();
    llm = mock<LlmClient>();
    Object.defineProperty(llm, "enabled", { value: true, writable: true });
    audit = mock<AuditService>();
    created = [];
    postings = [posting()];
    campaigns.find.mockResolvedValue(campaign());
    projects.getConfig.mockResolvedValue(outreachCfg());
    jobs.list.mockImplementation(() =>
      Promise.resolve({
        data: postings,
        meta: { page: 1, pageSize: 100, total: postings.length, totalPages: 1 },
      }),
    );
    suppressions.matcher.mockResolvedValue(new SuppressionMatcher([]));
    repo.draftedEmails.mockImplementation(() => Promise.resolve(new Set()));
    repo.emailedSince.mockImplementation(() => Promise.resolve(new Set()));
    repo.everReplied.mockImplementation(() => Promise.resolve(new Set()));
    repo.knownPhones.mockImplementation(() => Promise.resolve(new Set()));
    repo.createDraft.mockImplementation((d) => {
      created.push(d);
      return Promise.resolve({ ...d, status: "pending" } as Draft);
    });
    repo.createCall.mockImplementation((c) => Promise.resolve(c as unknown as Call));
    leads.getCompany.mockResolvedValue({ personalData: "full" } as never);
    llm.complete.mockResolvedValue({
      text: "Your Warehouse Associate opening in Austin is a strong fit for our audience. WarehouseJobs.com reaches 40,000 warehouse workers in Texas.",
      inputTokens: 1,
      outputTokens: 1,
    });
    svc = build();
  });

  it("approves new drafts as the system in automatic mode, leaving earlier pending drafts to a person", async () => {
    campaigns.find.mockResolvedValue(campaign({ mode: "automatic" }));
    repo.findDraft.mockImplementation((id) =>
      Promise.resolve(
        created.find((c) => c.id === id)
          ? ({ ...created.find((c) => c.id === id), status: "pending" } as Draft)
          : null,
      ),
    );
    repo.updateDraft.mockResolvedValue({} as Draft);
    const r = await svc.generate("c1", "system:automatic");
    expect(r).toMatchObject({ created: 1, autoApproved: 1 });
    expect(repo.updateDraft).toHaveBeenCalledWith(
      created[0]?.id,
      expect.objectContaining({ status: "approved", reviewedBy: "system:automatic" }),
    );
  });

  it("refuses to draft for a campaign that is not active", async () => {
    campaigns.find.mockResolvedValue(campaign({ status: "draft" }));
    await expect(svc.generate("c1", null)).rejects.toThrow(ConflictError);
  });

  it("groups a contact's postings into one draft, with the variant from the split", async () => {
    postings = [
      posting(),
      posting({ title: "Forklift Operator" }),
      posting({ contact: { email: "jobs@heb.com", name: null } }),
    ];
    const r = await svc.generate(campaign().id, "me");
    expect(r).toMatchObject({ created: 2, calls: 0 });
    const jordan = created.find((d) => d.contactEmail === "jordan.reyes@heb.com")!;
    expect(jordan.jobs.map((j) => j.title)).toEqual(["Warehouse Associate", "Forklift Operator"]);
    expect(jordan.variant).toBe(variantFor(campaign().id, "jordan.reyes@heb.com"));
    expect(jordan.subject).toBe("Warehouse Associate at H-E-B");
    expect(jordan.body).toContain("Media kit: https://app.test/api/v1/o/m/");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "outreach.drafts.generate" }),
    );
  });

  it("adds Claude's paragraph to variant B and falls back to the template when it is refused or fails", async () => {
    campaigns.find.mockResolvedValue(campaign({ abTestActive: false, abWinner: "B" }));
    let r = await svc.generate("c1", null);
    expect(created[0]).toMatchObject({ variant: "B", paragraphFallback: false });
    expect(created[0].body).toContain("reaches 40,000 warehouse workers");

    created = [];
    llm.complete.mockResolvedValue({ text: "Hi there! Visit https://x.co", inputTokens: 1, outputTokens: 1 });
    r = await svc.generate("c1", null);
    expect(r.paragraphFallbacks).toBe(1);
    expect(created[0]).toMatchObject({ personalParagraph: null, paragraphFallback: true });
    expect(created[0].body).toBe(
      `Hi Jordan,\n\nMedia kit: ${created[0].body.split("Media kit: ")[1].split("\n")[0]}\n\nBrian Staley, CEO`,
    );

    created = [];
    llm.complete.mockRejectedValue(new Error("overloaded"));
    expect((await svc.generate("c1", null)).paragraphFallbacks).toBe(1);

    created = [];
    llm.enabled = false;
    expect((await svc.generate("c1", null)).paragraphFallbacks).toBe(1);
  });

  it("uses the winner once the test is over, and template only for A", async () => {
    campaigns.find.mockResolvedValue(campaign({ abTestActive: false, abWinner: "A" }));
    await svc.generate("c1", null);
    expect(created[0]).toMatchObject({ variant: "A", personalParagraph: null, paragraphFallback: false });
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it("creates no draft for an ineligible contact and says why", async () => {
    postings = [
      posting({ contact: { email: "blocked@heb.com" } }),
      posting({ companyDomain: "blocked.co", contact: { email: "a@blocked.co", companyId: "co2" } }),
      posting({ contact: { email: "replied@heb.com" } }),
      posting({ contact: { email: "recent@heb.com" } }),
      posting({ contact: { email: "again@heb.com" } }),
      posting({ companyId: "eu", contact: { email: "eu.person@eu.de", companyId: "eu" } }),
      posting({ companyId: "gone", contact: { email: "x.y@gone.com", companyId: "gone" } }),
      posting({ contact: { email: null, phone: null } }),
      posting({ contact: null }),
    ];
    suppressions.matcher.mockResolvedValue(
      new SuppressionMatcher([
        { kind: "email", value: "blocked@heb.com" },
        { kind: "domain", value: "blocked.co" },
      ]),
    );
    repo.everReplied.mockResolvedValue(new Set(["replied@heb.com"]));
    repo.emailedSince.mockResolvedValue(new Set(["recent@heb.com"]));
    repo.draftedEmails.mockResolvedValue(new Set(["again@heb.com"]));
    leads.getCompany.mockImplementation((id) =>
      id === "gone"
        ? Promise.reject(new NotFoundError("Company", id))
        : Promise.resolve({ personalData: id === "eu" ? "generic_inboxes_only" : "full" } as never),
    );
    const r = await svc.generate("c1", null);
    expect(created).toEqual([]);
    expect(r.skipped).toEqual({
      "On the do-not-contact list": 2,
      "Already replied": 1,
      "Emailed recently": 1,
      "Already in this campaign": 1,
      "Region keeps generic inboxes only": 2,
    });
    expect(repo.emailedSince).toHaveBeenCalledWith(
      expect.any(Array),
      new Date(NOW.getTime() - 30 * 86_400_000),
    );
  });

  it("puts business phones on the call list once, never a suppressed one", async () => {
    postings = [
      posting({ contact: { phone: "+15125550100" } }),
      posting({ contact: { phone: "+15125550100" } }),
      posting({
        companyName: null,
        companyDomain: null,
        companyId: null,
        contact: { email: null, phone: "+15125550199", companyId: null },
      }),
      posting({ contact: { email: null, phone: "+15125550111", name: "Dana" } }),
    ];
    suppressions.matcher.mockResolvedValue(
      new SuppressionMatcher([{ kind: "phone", value: "+15125550111" }]),
    );
    const r = await svc.generate("c1", null);
    expect(r).toMatchObject({ created: 1, calls: 2 });
    expect(repo.createCall).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: "+15125550100",
        talkingPoints: expect.stringContaining("H-E-B is hiring:"),
      }),
    );
    expect(repo.createCall).toHaveBeenCalledWith(
      expect.objectContaining({ phone: "+15125550199", companyName: "the company" }),
    );
  });

  it("reads every page of fresh postings", async () => {
    jobs.list
      .mockResolvedValueOnce({ data: [posting()], meta: { page: 1, pageSize: 100, total: 2, totalPages: 2 } })
      .mockResolvedValueOnce({
        data: [posting({ contact: { email: "second@heb.com" } })],
        meta: { page: 2, pageSize: 100, total: 2, totalPages: 2 },
      });
    expect((await svc.generate("c1", null)).created).toBe(2);
    expect(jobs.list).toHaveBeenCalledWith(
      { projectSlug: "warehousejobs", freshness: "fresh", hiringContact: "found" },
      2,
      100,
    );
  });

  const draft = (o: Partial<Draft> = {}): Draft =>
    ({
      id: "d1",
      campaignId: campaign().id,
      companyName: "H-E-B",
      companyDomain: "heb.com",
      contactEmail: "jordan.reyes@heb.com",
      jobs: [
        {
          id: "j1",
          title: "Warehouse Associate",
          city: "Austin",
          state: "TX",
          postedOn: "2026-12-14",
          url: "u",
        },
      ],
      subject: "S",
      body: "Body",
      status: "pending",
      ...o,
    }) as Draft;

  it("shows the full text with the footer", async () => {
    repo.findDraft.mockResolvedValue(draft());
    const v = await svc.get("d1");
    expect(v.text).toMatch(
      /^Body\n\n--\nBrian Staley, CEO, WarehouseJobs.com\n1 Main St, Austin, TX 78701\n\n.*"Warehouse Associate" in Austin, TX\.\nUnsubscribe: https:\/\/app\.test\/api\/v1\/o\/u\/d1\./,
    );
    expect(v).toMatchObject({ campaignName: "Texas DCs", senderEmail: "bstaley@warehousejobs.com" });
    repo.listDrafts.mockResolvedValue({ rows: [draft(), draft({ id: "d2" })], total: 2 });
    const page = await svc.list({ status: "pending" });
    expect(page.data).toHaveLength(2);
    expect(campaigns.find).toHaveBeenCalledTimes(2);
    repo.findDraft.mockResolvedValue(null);
    await expect(svc.get("nope")).rejects.toThrow(NotFoundError);
  });

  it("edits only pending drafts and never an empty body", async () => {
    repo.findDraft.mockResolvedValue(draft({ status: "approved" }));
    await expect(svc.edit("d1", { subject: "x" }, null)).rejects.toThrow(ConflictError);
    repo.findDraft.mockResolvedValue(draft());
    await expect(svc.edit("d1", { body: "  " }, null)).rejects.toThrow(ValidationError);
    repo.updateDraft.mockResolvedValue(draft({ subject: "New" }));
    await svc.edit("d1", { subject: " New ", body: " B " }, "me");
    expect(repo.updateDraft).toHaveBeenCalledWith("d1", { subject: "New", body: "B" });
    await svc.edit("d1", {}, "me");
    expect(repo.updateDraft).toHaveBeenLastCalledWith("d1", {});
  });

  it("approves, rejects, skips and cancels drafts whose contact was suppressed since", async () => {
    const drafts: Record<string, Draft> = {
      ok: draft({ id: "ok" }),
      blocked: draft({ id: "blocked", contactEmail: "no@heb.com" }),
      done: draft({ id: "done", status: "sent" }),
    };
    repo.findDraft.mockImplementation((id) => Promise.resolve(drafts[id] ?? null));
    repo.updateDraft.mockResolvedValue(draft());
    suppressions.matcher.mockResolvedValue(new SuppressionMatcher([{ kind: "email", value: "no@heb.com" }]));
    expect(await svc.review(["ok", "blocked", "done", "missing", "ok"], "approve", "me")).toEqual({
      approved: 1,
      rejected: 0,
      cancelled: 1,
      skipped: 2,
    });
    expect(repo.updateDraft).toHaveBeenCalledWith(
      "ok",
      expect.objectContaining({ status: "approved", reviewedBy: "me", reviewedAt: NOW, rejectReason: null }),
    );
    expect(repo.updateDraft).toHaveBeenCalledWith(
      "blocked",
      expect.objectContaining({ status: "cancelled", rejectReason: "On the do-not-contact list" }),
    );
    expect(await svc.review(["ok"], "reject", "me", " Wrong person ")).toMatchObject({ rejected: 1 });
    expect(repo.updateDraft).toHaveBeenLastCalledWith(
      "ok",
      expect.objectContaining({ status: "rejected", rejectReason: "Wrong person" }),
    );
    await svc.review(["ok"], "reject", "me");
    expect(repo.updateDraft).toHaveBeenLastCalledWith("ok", expect.objectContaining({ rejectReason: null }));
  });
});

describe("CallsService", () => {
  const call = { id: "k1", phone: "+15125550100", companyName: "H-E-B", outcome: null, notes: "old" } as Call;
  let repo: MockProxy<OutreachRepository>;
  let suppressions: MockProxy<SuppressionsService>;
  let svc: CallsService;

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    suppressions = mock<SuppressionsService>();
    repo.findCall.mockResolvedValue(call);
    repo.updateCall.mockResolvedValue(call);
    repo.listCalls.mockResolvedValue({ rows: [call], total: 1 });
    svc = new CallsService(repo, suppressions, mock<AuditService>(), () => NOW);
  });

  it("records an outcome and keeps notes unless given", async () => {
    await svc.record("k1", { outcome: "spoke" }, "me");
    expect(repo.updateCall).toHaveBeenCalledWith("k1", {
      outcome: "spoke",
      notes: "old",
      calledBy: "me",
      calledAt: NOW,
    });
    await svc.record("k1", { outcome: null, notes: " " }, "me");
    expect(repo.updateCall).toHaveBeenLastCalledWith("k1", {
      outcome: null,
      notes: null,
      calledBy: null,
      calledAt: null,
    });
    expect(suppressions.create).not.toHaveBeenCalled();
    expect((await svc.list({ outcome: "open" })).data).toEqual([call]);
  });

  it("suppresses the number on do-not-call, even if it is already suppressed", async () => {
    suppressions.create.mockRejectedValueOnce(new ConflictError("exists"));
    await svc.record("k1", { outcome: "do_not_call" }, "me");
    expect(suppressions.create).toHaveBeenCalledWith(
      { kind: "phone", value: "+15125550100", reason: "Asked not to be called (H-E-B)" },
      "me",
    );
    suppressions.create.mockRejectedValueOnce(new Error("db down"));
    await expect(svc.record("k1", { outcome: "do_not_call" }, "me")).rejects.toThrow("db down");
    repo.findCall.mockResolvedValue(null);
    await expect(svc.record("x", { outcome: "spoke" }, null)).rejects.toThrow(NotFoundError);
  });
});

describe("PublicLinksService and controller", () => {
  const l = links();
  const token = (purpose: "unsubscribe" | "media-kit") =>
    (purpose === "unsubscribe" ? l.unsubscribeUrl("d1") : l.mediaKitLink("d1")).split("/").at(-1)!;
  let repo: MockProxy<OutreachRepository>;
  let suppressions: MockProxy<SuppressionsService>;
  let svc: PublicLinksService;
  let ctrl: PublicLinksController;
  const res = () => {
    const r = {
      status: jest.fn(),
      type: jest.fn(),
      send: jest.fn(),
      redirect: jest.fn(),
      setHeader: jest.fn(),
    };
    r.status.mockReturnValue(r);
    r.type.mockReturnValue(r);
    return r;
  };

  beforeEach(() => {
    repo = mock<OutreachRepository>();
    suppressions = mock<SuppressionsService>();
    repo.findDraft.mockResolvedValue({
      id: "d1",
      campaignId: "c1",
      contactEmail: "jordan<x>@heb.com",
      companyName: "H-E-B",
    } as Draft);
    repo.findCampaign.mockResolvedValue(campaign());
    svc = new PublicLinksService(repo, l, suppressions, () => NOW);
    ctrl = new PublicLinksController(svc);
  });

  it("counts a media-kit click and redirects; 404 for a forged link", async () => {
    const r = res();
    await ctrl.mediaKit(token("media-kit"), r as unknown as Response);
    expect(repo.recordClick).toHaveBeenCalledWith("d1", NOW);
    expect(r.redirect).toHaveBeenCalledWith(302, "https://warehousejobs.com/media-kit");
    const bad = res();
    await ctrl.mediaKit(token("unsubscribe"), bad as unknown as Response);
    expect(bad.status).toHaveBeenCalledWith(404);
    repo.findCampaign.mockResolvedValue(null);
    expect(await svc.mediaKit(token("media-kit"))).toBeNull();
  });

  it("shows a confirm page, then unsubscribes in one click", async () => {
    const page = res();
    await ctrl.confirm(token("unsubscribe"), page as unknown as Response);
    expect(page.send.mock.calls[0][0]).toContain("jordan&#60;x&#62;@heb.com");
    expect(page.send.mock.calls[0][0]).toContain('<form method="post">');
    expect(suppressions.create).not.toHaveBeenCalled();

    suppressions.create.mockRejectedValueOnce(new ConflictError("exists"));
    const done = res();
    await ctrl.unsubscribe(token("unsubscribe"), done as unknown as Response);
    expect(suppressions.create).toHaveBeenCalledWith(
      { kind: "email", value: "jordan<x>@heb.com", reason: "Unsubscribed from outreach (H-E-B)" },
      null,
    );
    expect(repo.markUnsubscribed).toHaveBeenCalledWith("d1", NOW);
    expect(done.send.mock.calls[0][0]).toContain("unsubscribed");

    suppressions.create.mockRejectedValueOnce(new Error("db down"));
    await expect(svc.unsubscribe(token("unsubscribe"))).rejects.toThrow("db down");

    for (const fn of [ctrl.confirm.bind(ctrl), ctrl.unsubscribe.bind(ctrl)]) {
      const bad = res();
      await fn("forged.token", bad as unknown as Response);
      expect(bad.status).toHaveBeenCalledWith(404);
    }
    repo.findDraft.mockResolvedValue(null);
    expect(await svc.unsubscribeTarget(token("unsubscribe"))).toBeNull();
  });
});

describe("outreach controllers", () => {
  it("pass requests through with the admin's email and campaign defaults", async () => {
    const campaigns = mock<CampaignsService>();
    const drafts = mock<DraftsService>();
    const calls = mock<CallsService>();
    const generation = mock<DraftGenerationService>();
    const sending = mock<SendingService>();
    const automatic = mock<AutomaticService>();
    const c = new CampaignsController(campaigns, generation, automatic);
    const {
      id: _i,
      senderName: _s,
      mode: _m,
      status: _st,
      abTestActive: _a,
      abWinner: _w,
      pausedReason: _pr,
      generation: _g,
      automaticSince: _as,
      automaticBy: _ab,
      createdBy: _c,
      createdAt: _ca,
      updatedAt: _u,
      dailyCap: _d,
      sendDays: _sd,
      sendStartHour: _sh,
      sendEndHour: _se,
      ...body
    } = campaign();
    await c.create(body, admin);
    expect(campaigns.create).toHaveBeenCalledWith(
      "warehousejobs",
      expect.objectContaining({ dailyCap: 25, sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 16 }),
      admin.email,
    );
    await c.list({});
    await c.get("c1");
    await c.update("c1", { dailyCap: 5 }, admin);
    await c.activate("c1", admin);
    await c.pause("c1", admin);
    await c.generate("c1", admin);
    await c.results("c1");
    await c.endAbTest("c1", { winner: "A" }, admin);
    expect(campaigns.setStatus).toHaveBeenCalledWith("c1", "paused", admin.email);
    expect(campaigns.endAbTest).toHaveBeenCalledWith("c1", "A", admin.email);
    expect(generation.request).toHaveBeenCalledWith("c1", admin.email);

    await c.readiness("c1");
    await c.setMode("c1", { mode: "approval" }, admin);
    expect(automatic.setMode).toHaveBeenCalledWith("c1", "approval", admin);
    const d = new DraftsController(drafts, calls, sending);
    await d.complaint("d1", admin);
    expect(sending.recordComplaint).toHaveBeenCalledWith("d1", admin.email);
    await d.list({ status: "pending", page: 2 });
    expect(drafts.list).toHaveBeenCalledWith({ status: "pending" }, 2, undefined);
    await d.get("d1");
    await d.edit("d1", { subject: "x" }, admin);
    await d.review({ decision: "reject", ids: ["d1"], reason: "no" }, admin);
    expect(drafts.review).toHaveBeenCalledWith(["d1"], "reject", admin.email, "no");
    await d.listCalls({ outcome: "open" });
    await d.recordCall("k1", {}, admin);
    expect(calls.record).toHaveBeenCalledWith("k1", { outcome: null, notes: undefined }, admin.email);
  });
});
