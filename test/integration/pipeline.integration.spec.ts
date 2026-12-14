import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, OutboxRelayService, PrismaService, TransactionRunner } from "@core/database";
import { CrawlerService } from "../../src/domains/crawling/services/crawler.service";
import { SITE_CRAWLS_QUEUE } from "../../src/domains/crawling/crawling.tokens";
import { SEARCH_RUN_REPOSITORY, SEARCH_RUNS_QUEUE } from "../../src/domains/discovery/discovery.tokens";
import { planExecutions } from "../../src/domains/discovery/domain/search-profile";
import type { SearchRunRepository } from "../../src/domains/discovery/repositories/search-run.repository";
import { SearchProfilesService } from "../../src/domains/discovery/services/search-profiles.service";
import { SearchRunsService } from "../../src/domains/discovery/services/search-runs.service";
import { truncateAllTables } from "@test/helpers/truncate";

const until = async (check: () => Promise<boolean>, ms = 15_000) => {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe("Worker pipeline: search run → accepted hits → sites → crawl jobs (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let relay: OutboxRelayService;
  let runs: SearchRunsService;
  const crawled: string[] = [];

  beforeAll(async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true";
    const { WorkerModule } = await import("../../src/worker.module.js");
    app = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(CrawlerService)
      .useValue({ crawl: async (id: string) => void crawled.push(id), recordFailure: async () => undefined })
      .compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    for (const q of [SEARCH_RUNS_QUEUE, SITE_CRAWLS_QUEUE, DOMAIN_EVENTS_QUEUE])
      await app.get<Queue>(getQueueToken(q)).obliterate({ force: true });
    await app.init(); // loads the project YAML, mirrors profiles, starts the queue workers
    relay = app.get(OutboxRelayService);
    runs = app.get(SearchRunsService);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OUTBOX_RELAY_DISABLED;
  });

  const testProfile = async () =>
    (await app.get(SearchProfilesService).list("warehousejobs")).find(
      (p) => p.name === "Test run (5 metros)",
    )!;

  it("runs a search in the worker and crawls every accepted site once", async () => {
    const run = (await runs.start((await testProfile()).id, "manual", "ops@warehousejobs.com"))!;
    await until(async () => (await runs.get(run.id)).status === "completed");
    expect(await runs.get(run.id)).toMatchObject({ queriesExecuted: 30, hitsAccepted: 11 });

    await until(async () => {
      await relay.publishBatch();
      return (await prisma.site.count()) === 11 && crawled.length === 11;
    });
    expect(new Set(crawled).size).toBe(11);
    const dhl = await prisma.site.findUniqueOrThrow({
      where: { domain: "dhl.com" },
      include: { sources: true },
    });
    expect(dhl.sources.length).toBe(1);
    expect(
      await prisma.processedEvent.count({ where: { handler: "SiteCrawlsProcessor.onHitAccepted" } }),
    ).toBe(11);
  });

  it("finishes a run whose queued job was lost (e.g. Redis restarted) when the worker recovers", async () => {
    const profile = await testProfile();
    const lost = await app
      .get(TransactionRunner)
      .run((tx) =>
        app
          .get<SearchRunRepository>(SEARCH_RUN_REPOSITORY)
          .create(
            { profileId: profile.id, trigger: "manual", requestedBy: null, plan: planExecutions(profile) },
            tx,
          ),
      );
    expect((await runs.get(lost.id)).status).toBe("queued");
    expect(await runs.recoverUnfinished()).toBe(1); // what the worker does on start
    await until(async () => (await runs.get(lost.id)).status === "completed");
    expect((await runs.get(lost.id)).queriesExecuted).toBe(30);
  });
});
