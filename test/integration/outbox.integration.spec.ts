import { getQueueToken } from "@nestjs/bullmq";
import { Injectable, Module } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { CoreModule } from "@core/core.module";
import {
  createDomainEvent,
  DOMAIN_EVENTS_QUEUE,
  DomainEventDispatcher,
  EventsModule,
  OnDomainEvent,
  OutboxRelayService,
  OutboxService,
  PrismaService,
  type DomainEvent,
} from "@core/database";
import { truncateAllTables } from "@test/helpers/truncate";

@Injectable()
class RecordingHandler {
  static seen: string[] = [];
  @OnDomainEvent("TestThingHappened")
  handle(e: DomainEvent) {
    RecordingHandler.seen.push(e.aggregateId);
  }
}

@Module({ providers: [RecordingHandler] })
class TestHandlersModule {}

describe("Outbox → relay → BullMQ → dispatcher (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let outbox: OutboxService;
  let relay: OutboxRelayService;
  let dispatcher: DomainEventDispatcher;
  let queue: Queue;

  beforeAll(async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true"; // drive the relay by hand for deterministic tests
    app = await Test.createTestingModule({
      imports: [CoreModule, EventsModule, TestHandlersModule],
    }).compile();
    await app.init();
    prisma = app.get(PrismaService);
    outbox = app.get(OutboxService);
    relay = app.get(OutboxRelayService);
    dispatcher = app.get(DomainEventDispatcher);
    queue = app.get(getQueueToken(DOMAIN_EVENTS_QUEUE));
  });

  beforeEach(async () => {
    await truncateAllTables(prisma);
    await queue.obliterate({ force: true });
    await queue.pause(); // obliterate clears the paused flag; keep jobs in the queue for inspection
    RecordingHandler.seen = [];
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await app.close();
    delete process.env.OUTBOX_RELAY_DISABLED;
  });

  it("never publishes an event recorded in a transaction that rolled back", async () => {
    const e = createDomainEvent("TestThingHappened", "Thing", "t-rollback", {});
    await expect(
      prisma.$transaction(async (tx) => {
        await outbox.record(tx, e);
        throw new Error("business rule failed");
      }),
    ).rejects.toThrow("business rule failed");
    expect(await prisma.outboxEvent.count()).toBe(0);
    expect(await relay.publishBatch()).toBe(0);
    expect(await queue.getJob(e.id)).toBeUndefined();
  });

  it("publishes a committed event once, with the event id as the job id", async () => {
    const e = createDomainEvent("TestThingHappened", "Thing", "t1", { n: 1 });
    await prisma.$transaction((tx) => outbox.record(tx, e));
    expect(await relay.publishBatch()).toBe(1);
    expect(await relay.publishBatch()).toBe(0);
    const job = await queue.getJob(e.id);
    expect(job?.data).toMatchObject({
      id: e.id,
      name: "TestThingHappened",
      aggregateId: "t1",
      payload: { n: 1 },
    });
    expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: e.id } })).publishedAt).not.toBeNull();
  });

  it("publishes events recorded while no relay was running (worker restart)", async () => {
    const events = [1, 2, 3].map((i) => createDomainEvent("TestThingHappened", "Thing", `t${i}`, {}));
    await prisma.$transaction((tx) => outbox.record(tx, ...events));
    const restarted = app.get(OutboxRelayService);
    expect(await restarted.publishBatch()).toBe(3);
    expect(await queue.count()).toBe(3);
  });

  it("dispatches to @OnDomainEvent handlers exactly once per event", async () => {
    const e = createDomainEvent("TestThingHappened", "Thing", "t-once", {});
    await dispatcher.dispatch(e);
    await dispatcher.dispatch(e);
    expect(RecordingHandler.seen).toEqual(["t-once"]);
    expect(await prisma.processedEvent.count({ where: { eventId: e.id } })).toBe(1);
  });

  it("end to end: the worker consumes the published job and runs the handler", async () => {
    await queue.resume();
    const e = createDomainEvent("TestThingHappened", "Thing", "t-e2e", {});
    await prisma.$transaction((tx) => outbox.record(tx, e));
    await relay.publishBatch();
    const deadline = Date.now() + 10_000;
    while (!RecordingHandler.seen.includes("t-e2e") && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    expect(RecordingHandler.seen).toEqual(["t-e2e"]);
  });
});
