import type { AuditService } from "@core/audit";
import type { TransactionRunner } from "@core/database";
import type { StorageService } from "@core/storage";
import { SuppressionMatcher, type Suppression } from "@domains/compliance";
import type { SitesService } from "@domains/crawling";
import type { ProjectsService } from "@domains/projects";
import { SuppressionsService } from "../../../../src/domains/compliance/services/suppressions.service";
import type { PageExtraction } from "../../../../src/domains/extraction/domain/extraction";
import { ExtractionService } from "../../../../src/domains/extraction/services/extraction.service";
import type { CompanyDraft } from "../../../../src/domains/leads/domain/company-draft";
import type { LeadRepository } from "../../../../src/domains/leads/repositories/lead.repository";
import { LeadsService } from "../../../../src/domains/leads/services/leads.service";

const tx = { run: (fn: (t: unknown) => unknown) => fn("tx") } as unknown as TransactionRunner;
const outbox = () => ({ record: jest.fn() });
const now = () => new Date("2026-12-14T12:00:00Z");
const site = { id: "s1", domain: "acme.com", projects: ["warehousejobs"] };
const page = {
  id: "p1",
  siteId: "s1",
  url: "https://acme.com/",
  pageType: "home",
  contentHash: "h",
  storageKey: "k",
};

function extractionRepo() {
  const rows = new Map<string, PageExtraction>();
  return {
    rows,
    find: jest.fn(async (pageId: string) => rows.get(pageId) ?? null),
    save: jest.fn(async (e: Omit<PageExtraction, "id" | "findingCount">) => {
      const r = { ...e, id: `e-${e.pageId}`, findingCount: e.findings.length };
      rows.set(e.pageId, r);
      return r;
    }),
    listBySite: jest.fn(async () => [...rows.values()]),
  };
}

describe("ExtractionService", () => {
  const sites = { pageSources: jest.fn(async () => ({ site, pages: [page] })) } as unknown as SitesService;
  const make = (storage: Partial<StorageService>, repo = extractionRepo(), ob = outbox()) => ({
    repo,
    ob,
    svc: new ExtractionService(repo, sites, storage as StorageService, tx, ob, now),
  });
  const input = {
    pageId: "p1",
    siteId: "s1",
    domain: "acme.com",
    url: "https://acme.com/",
    pageType: "home" as const,
    contentHash: "h",
    storageKey: "k",
  };

  it("extracts, records the event, and skips unchanged pages", async () => {
    const { svc, ob, repo } = make({
      enabled: true,
      getText: async () => '<a href="mailto:info@acme.com">x</a>',
    });
    const e = await svc.extractPage(input);
    expect(e).toMatchObject({ status: "done", findingCount: 1, extractedAt: now() });
    expect(ob.record).toHaveBeenCalledWith(
      "tx",
      expect.objectContaining({
        name: "FindingsExtracted",
        payload: expect.objectContaining({ findingCount: 1 }),
      }),
    );
    await svc.extractPage(input);
    expect(repo.save).toHaveBeenCalledTimes(1);
    await svc.extractPage(input, { force: true });
    expect(repo.save).toHaveBeenCalledTimes(2);
  });

  it("skips pages without stored HTML and records read failures", async () => {
    expect((await make({ enabled: false }).svc.extractPage(input)).status).toBe("skipped");
    expect((await make({ enabled: true }).svc.extractPage({ ...input, storageKey: null })).status).toBe(
      "skipped",
    );
    const failing = make({ enabled: true, getText: async () => Promise.reject(new Error("boom")) });
    expect(await failing.svc.extractPage(input)).toMatchObject({ status: "failed", reason: "boom" });
    const odd = make({
      enabled: true, // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a non-Error rejection on purpose
      getText: async () => Promise.reject("weird"),
    });
    expect(await odd.svc.extractPage(input)).toMatchObject({ status: "failed", reason: "weird" });
  });

  it("re-extracts a site and reports pending pages", async () => {
    const { svc } = make({ enabled: true, getText: async () => "<p>Call 312-555-0160</p>" });
    expect((await svc.siteFindings("s1")).pages[0]).toMatchObject({ status: "pending", extractedAt: null });
    const r = await svc.extractSite("s1");
    expect(r.pages[0]).toMatchObject({ status: "done", findingCount: 1 });
    expect(r.findings[0]).toMatchObject({ value: "+13125550160", sources: [{ pageId: "p1" }] });
  });
});

describe("SuppressionsService", () => {
  const rows: Suppression[] = [];
  const repo = {
    list: jest.fn(async () => ({ rows, total: rows.length })),
    all: jest.fn(async () => rows),
    find: jest.fn(
      async (kind: string, value: string) => rows.find((r) => r.kind === kind && r.value === value) ?? null,
    ),
    create: jest.fn(async (s: Omit<Suppression, "id" | "createdAt">) => {
      const r = { ...s, id: `id${rows.length}`, createdAt: now() };
      rows.push(r);
      return r;
    }),
  };
  const audit = { record: jest.fn() };
  const ob = outbox();
  const svc = new SuppressionsService(repo, tx, ob, audit as unknown as AuditService);

  it("normalises, audits, emits, rejects duplicates and invalid values", async () => {
    const s = await svc.create(
      { kind: "domain", value: "https://www.Acme.com/x", reason: " spam " },
      "ops@x.com",
    );
    expect(s).toMatchObject({ value: "acme.com", reason: "spam", createdBy: "ops@x.com" });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "suppression.create" }),
      "tx",
    );
    expect(ob.record).toHaveBeenCalledWith("tx", expect.objectContaining({ name: "SuppressionAdded" }));
    await expect(svc.create({ kind: "domain", value: "acme.com", reason: "x" }, null)).rejects.toMatchObject({
      status: 409,
    });
    await expect(svc.create({ kind: "email", value: "nope", reason: "x" }, null)).rejects.toMatchObject({
      status: 422,
    });
    expect((await svc.list({}, 1, 10)).meta.total).toBe(1);
    expect((await svc.matcher()).domainSuppressed("acme.com")).toBe(true);
  });
});

describe("LeadsService", () => {
  const findings = {
    siteId: "s1",
    domain: "acme.com",
    pages: [
      {
        pageId: "p1",
        url: "https://acme.com/",
        pageType: "home",
        status: "done",
        reason: null,
        findingCount: 2,
        extractedAt: now(),
      },
    ],
    findings: [
      {
        kind: "email",
        value: "jane.smith@acme.com",
        data: { generic: false, personName: "Jane Smith" },
        confidence: 0.95,
        evidence: "e",
        method: "mailto",
        sources: [{ pageId: "p1", url: "u", pageType: "home" }],
      },
      {
        kind: "phone",
        value: "+13125550100",
        data: {},
        confidence: 0.95,
        evidence: "e",
        method: "tel",
        sources: [{ pageId: "p1", url: "u", pageType: "home" }],
      },
    ],
  };
  const extraction = { siteFindings: jest.fn(async () => findings) };
  const sites = { get: jest.fn(async () => site), linkCompany: jest.fn() };
  const projects = {
    get: jest.fn(async (slug: string) =>
      slug === "gone"
        ? Promise.reject(new Error("x"))
        : { regions: [{ code: "US", enabled: true, personalData: "full" }] },
    ),
    getConfig: jest.fn(async (slug: string) =>
      slug === "gone" ? Promise.reject(new Error("x")) : { enterprise_watchlist: ["acme.com"] },
    ),
  };
  const suppressions = { matcher: jest.fn(async () => new SuppressionMatcher([])) };
  const repo = {
    saveDraft: jest.fn(async () => "c1"),
    applySuppression: jest.fn(async () => 3),
    listCompanies: jest.fn(async () => ({ rows: [], total: 0 })),
    findCompany: jest.fn(async (id: string) => (id === "c1" ? { id } : null)),
    listContacts: jest.fn(async () => ({ rows: [], total: 0 })),
    findContact: jest.fn(async (id: string) => (id === "k1" ? { id } : null)),
  };
  const svc = new LeadsService(
    repo as unknown as LeadRepository,
    extraction as unknown as ExtractionService,
    sites as unknown as SitesService,
    projects as unknown as ProjectsService,
    suppressions as never,
    tx,
    now,
  );

  it("builds the company under the project's region policy and links the site", async () => {
    expect(await svc.rebuildFromSite("s1")).toBe("c1");
    const [draft, slugs] = repo.saveDraft.mock.calls[0] as unknown as [CompanyDraft, string[]];
    expect(slugs).toEqual(["warehousejobs"]);
    expect(draft).toMatchObject({
      country: "US",
      region: "US",
      personalData: "full",
      segment: "enterprise",
      contacts: [{ name: "Jane Smith" }],
    });
    expect(sites.linkCompany).toHaveBeenCalledWith("s1", "c1", "tx");
  });

  it("treats a project it cannot read as having no settings (generic inboxes only)", async () => {
    sites.get.mockResolvedValueOnce({ ...site, projects: ["gone"] });
    await svc.rebuildFromSite("s1");
    const draft = (repo.saveDraft.mock.calls.at(-1) as unknown as [CompanyDraft])[0];
    expect(draft).toMatchObject({ personalData: "generic_inboxes_only", contacts: [], segment: "unknown" });
  });

  it("does nothing until a page has been extracted", async () => {
    extraction.siteFindings.mockResolvedValueOnce({
      ...findings,
      pages: [{ ...findings.pages[0], status: "skipped" }],
    });
    expect(await svc.rebuildFromSite("s1")).toBeNull();
  });

  it("reads, paginates and 404s", async () => {
    expect(await svc.applySuppression("email", "a@x.com")).toBe(3);
    expect((await svc.listCompanies({}, 1, 10)).meta).toMatchObject({ total: 0, page: 1 });
    await expect(svc.getCompany("c1")).resolves.toEqual({ id: "c1" });
    await expect(svc.getCompany("nope")).rejects.toMatchObject({ status: 404 });
    await svc.companyContacts("c1");
    expect(repo.listContacts).toHaveBeenCalledWith({ companyId: "c1" }, 0, 20);
    await expect(svc.getContact("k1")).resolves.toEqual({ id: "k1" });
    await expect(svc.getContact("nope")).rejects.toMatchObject({ status: 404 });
  });
});
