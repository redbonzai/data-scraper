import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, OutboxRelayService, PrismaService } from "@core/database";
import { JobPostingsService } from "@domains/jobs";
import { DIRECTED_SEARCHES_QUEUE } from "../../src/domains/discovery/discovery.tokens";
import { DirectedRunsService } from "../../src/domains/discovery/services/directed-runs.service";
import { TargetSourcesService } from "../../src/domains/discovery/services/target-sources.service";
import { truncateAllTables } from "@test/helpers/truncate";

describe("Worker: source check → directed search → job postings (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let relay: OutboxRelayService;

  const until = async (check: () => Promise<boolean>, ms = 15_000) => {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error("timed out");
      await relay.publishBatch();
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  beforeAll(async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true";
    const { WorkerModule } = await import("../../src/worker.module.js");
    app = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    for (const q of [DIRECTED_SEARCHES_QUEUE, DOMAIN_EVENTS_QUEUE])
      await app.get<Queue>(getQueueToken(q)).obliterate({ force: true });
    await app.init();
    relay = app.get(OutboxRelayService);
    await app.get(TargetSourcesService).syncProject("warehousejobs");
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OUTBOX_RELAY_DISABLED;
  });

  it("checks every source by itself, leaves restricted ones unread, and stores what a search finds", async () => {
    await until(async () => (await prisma.targetSource.count({ where: { support: "pending" } })) === 0);
    const unsupported = await prisma.targetSource.findMany({
      where: { support: "unsupported" },
      select: { termsStatus: true },
    });
    expect(unsupported).toEqual([
      { termsStatus: "restricted" },
      { termsStatus: "restricted" },
      { termsStatus: "restricted" },
    ]);

    const ups = await prisma.targetSource.findFirstOrThrow({ where: { name: "UPS" } });
    const run = (await app.get(DirectedRunsService).start(ups.id, "manual", "ops@warehousejobs.com"))!;
    await until(
      async () =>
        (await prisma.directedRun.findUniqueOrThrow({ where: { id: run.id } })).status === "completed",
    );
    await until(async () => (await prisma.jobPosting.count()) === 3);
    const fresh = await app
      .get(JobPostingsService)
      .list({ projectSlug: "warehousejobs", freshness: "fresh" });
    // Two dated within the window, and the undated one first seen today (owner, 2026-12-18).
    expect(fresh.meta.total).toBe(3);
  });
});
