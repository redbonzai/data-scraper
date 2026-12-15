import type { AuditService } from "@core/audit";
import type { StorageService } from "@core/storage";
import type { SitesService } from "@domains/crawling";
import type { Queue } from "bullmq";
import { BackfillController } from "../../../../src/domains/extraction/controllers/backfill.controller";
import { backfillAction } from "../../../../src/domains/extraction/domain/backfill";
import type { ExtractionRepository } from "../../../../src/domains/extraction/repositories/extraction.repository";
import { BackfillService } from "../../../../src/domains/extraction/services/backfill.service";
import type { ExtractionService } from "../../../../src/domains/extraction/services/extraction.service";
import { ReadSiteProcessor } from "../../../../src/domains/extraction/services/read-site.processor";

const V = "rules-1";
const stored = (id: string) => ({ id, contentHash: `h-${id}`, storageKey: `k-${id}` });
const read = (
  id: string,
  o: Partial<{ status: "done" | "skipped" | "failed"; extractorVersion: string; contentHash: string }> = {},
) => [id, { contentHash: `h-${id}`, extractorVersion: V, status: "done" as const, ...o }] as const;

describe("backfillAction", () => {
  it.each([
    ["pending", [stored("a")], [], "in_progress"],
    ["crawling", [], [], "in_progress"],
    ["blocked", [], [], "blocked"],
    ["error", [stored("a")], [read("a")], "crawl"],
    ["done", [], [], "crawl"],
    ["done", [stored("a"), { id: "b", contentHash: "h-b", storageKey: null }], [read("a")], "crawl"],
    ["done", [stored("a"), stored("b")], [read("a")], "read"],
    ["done", [stored("a")], [read("a", { status: "skipped" })], "read"],
    ["done", [stored("a")], [read("a", { extractorVersion: "rules-0" })], "read"],
    ["done", [stored("a")], [read("a", { contentHash: "old" })], "read"],
    ["done", [stored("a"), stored("b")], [read("a"), read("b")], "up_to_date"],
  ] as const)("%s site with %j pages → %s", (status, pages, done, action) =>
    expect(backfillAction({ status, pages: [...pages] }, new Map(done.map(([k, v]) => [k, v])), V)).toBe(
      action,
    ),
  );
});

describe("BackfillService", () => {
  const site = (id: string, status: string) => ({ id, domain: `${id}.com`, status, projects: [] });
  const SITES = [
    site("crawl", "error"),
    site("read", "done"),
    site("ok", "done"),
    site("busy", "crawling"),
    site("robots", "blocked"),
  ];
  const PAGES: Record<string, ReturnType<typeof stored>[]> = {
    crawl: [],
    read: [stored("r1")],
    ok: [stored("o1")],
    busy: [],
    robots: [],
  };

  function make(storageEnabled = true) {
    const sites = {
      list: jest.fn(async (_f: unknown, page: number) => ({
        data: page === 1 ? SITES.slice(0, 3) : SITES.slice(3),
        meta: { total: SITES.length, page, pageSize: 3, totalPages: 2 },
      })),
      pageSources: jest.fn(async (id: string) => ({
        site: SITES.find((s) => s.id === id),
        pages: PAGES[id],
      })),
      enqueue: jest.fn(),
    };
    const extractions = {
      listBySite: jest.fn(async (id: string) =>
        id === "ok" ? [{ pageId: "o1", contentHash: "h-o1", extractorVersion: V, status: "done" }] : [],
      ),
    };
    const audit = { record: jest.fn() };
    const queue = { add: jest.fn() };
    const svc = new BackfillService(
      sites as unknown as SitesService,
      extractions as unknown as ExtractionRepository,
      { enabled: storageEnabled } as StorageService,
      audit as unknown as AuditService,
      queue as unknown as Queue,
    );
    return { svc, sites, audit, queue };
  }

  it("plans across every page of sites without side effects", async () => {
    const { svc, sites, queue } = make();
    expect(await svc.plan()).toEqual({
      sites: 5,
      crawl: 1,
      read: 1,
      upToDate: 1,
      inProgress: 1,
      blocked: 1,
      storageEnabled: true,
    });
    expect(sites.list).toHaveBeenCalledTimes(2);
    expect(sites.enqueue).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("queues crawls and reads, and audits the run", async () => {
    const { svc, sites, queue, audit } = make();
    const r = await svc.run("ops@x.com");
    expect(r).toMatchObject({ queuedCrawls: 1, queuedReads: 1 });
    expect(sites.enqueue).toHaveBeenCalledWith("crawl");
    expect(queue.add).toHaveBeenCalledWith(
      "read-site",
      { siteId: "read" },
      expect.objectContaining({ jobId: "read-read" }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ actor: "ops@x.com", action: "backfill.run" }),
    );
  });

  it("refuses to re-crawl while object storage is off", async () => {
    const { svc, sites } = make(false);
    await expect(svc.run(null)).rejects.toMatchObject({ status: 409 });
    expect(sites.enqueue).not.toHaveBeenCalled();
  });

  it("wires the controller and the read processor", async () => {
    const backfill = { plan: jest.fn(async () => "plan"), run: jest.fn(async () => "result") };
    const c = new BackfillController(backfill as unknown as BackfillService);
    await expect(c.plan()).resolves.toBe("plan");
    await expect(c.run({ email: "ops@x.com" } as never)).resolves.toBe("result");
    expect(backfill.run).toHaveBeenCalledWith("ops@x.com");

    const extraction = { extractSite: jest.fn() };
    await new ReadSiteProcessor(extraction as unknown as ExtractionService).process({
      data: { siteId: "s1" },
    } as never);
    expect(extraction.extractSite).toHaveBeenCalledWith("s1", { force: false });
  });
});
