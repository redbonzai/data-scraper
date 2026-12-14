import type { Queue } from "bullmq";
import { mock } from "jest-mock-extended";
import type { DiscoveryService, MetadataScanner } from "@nestjs/core";
import { Reflector } from "@nestjs/core";
import {
  createDomainEvent,
  DomainEventDispatcher,
  OnDomainEvent,
  OutboxRelayService,
  OutboxService,
  type DomainEvent,
  type PrismaService,
} from "@core/database";
import { DomainEventProcessor } from "@core/database/domain-event.processor";
import { RELAY_BATCH_SIZE } from "@core/database/outbox-relay.service";

describe("createDomainEvent", () => {
  it("creates an event with a uuid and timestamp", () => {
    const now = new Date("2026-12-11T00:00:00Z");
    const e = createDomainEvent("AccessRuleChanged", "AccessRule", "r1", { active: false }, now);
    expect(e).toMatchObject({
      name: "AccessRuleChanged",
      aggregateType: "AccessRule",
      aggregateId: "r1",
      occurredAt: now,
      payload: { active: false },
    });
    expect(e.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("requires PascalCase names", () => {
    expect(() => createDomainEvent("access_rule_changed", "AccessRule", "r1", {})).toThrow(/PascalCase/);
  });
});

describe("OutboxService", () => {
  it("writes events through the caller's transaction client", async () => {
    const tx = { outboxEvent: { createMany: jest.fn() } };
    const e = createDomainEvent("CompanyDiscovered", "Company", "c1", { domain: "acme.com" });
    await new OutboxService().record(tx as never, e);
    expect(tx.outboxEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: e.id,
          name: e.name,
          aggregateType: "Company",
          aggregateId: "c1",
          payload: { domain: "acme.com" },
          occurredAt: e.occurredAt,
        },
      ],
    });
  });

  it("does nothing for no events", async () => {
    const tx = { outboxEvent: { createMany: jest.fn() } };
    await new OutboxService().record(tx as never);
    expect(tx.outboxEvent.createMany).not.toHaveBeenCalled();
  });
});

describe("OutboxRelayService", () => {
  const row = (id: string) => ({
    id,
    name: "X",
    aggregate_type: "A",
    aggregate_id: "a1",
    payload: { n: 1 },
    occurred_at: new Date(0),
  });

  function setup(rows: ReturnType<typeof row>[], addImpl?: () => Promise<unknown>) {
    const tx = { $queryRaw: jest.fn().mockResolvedValue(rows), outboxEvent: { update: jest.fn() } };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const queue = mock<Queue>();
    queue.add.mockImplementation((addImpl ?? (async () => ({}))) as never);
    return { relay: new OutboxRelayService(prisma, queue), tx, queue };
  }

  it("publishes each row with the event id as job id and marks it published", async () => {
    const { relay, tx, queue } = setup([row("e1"), row("e2")]);
    expect(await relay.publishBatch()).toBe(2);
    expect(queue.add).toHaveBeenCalledWith(
      "X",
      expect.objectContaining({ id: "e1", aggregateId: "a1" }),
      expect.objectContaining({ jobId: "e1" }),
    );
    expect(tx.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { publishedAt: expect.any(Date) },
    });
  });

  it("records the failure and keeps the row unpublished when the queue rejects", async () => {
    const { relay, tx } = setup([row("e1")], async () => Promise.reject(new Error("redis down")));
    jest
      .spyOn((relay as unknown as { logger: { warn: () => void } }).logger, "warn")
      .mockImplementation(() => undefined);
    expect(await relay.publishBatch()).toBe(0);
    expect(tx.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { attempts: { increment: 1 }, lastError: "redis down" },
    });
  });

  it("polls on an interval, drains full batches, survives errors, and stops on shutdown", async () => {
    jest.useFakeTimers();
    const { relay } = setup([]);
    const spy = jest
      .spyOn(relay, "publishBatch")
      .mockResolvedValueOnce(RELAY_BATCH_SIZE)
      .mockResolvedValueOnce(3)
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValue(0);
    const err = jest
      .spyOn((relay as unknown as { logger: { error: () => void } }).logger, "error")
      .mockImplementation(() => undefined);
    relay.onModuleInit();
    await jest.advanceTimersByTimeAsync(1000);
    expect(spy).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1000);
    expect(err).toHaveBeenCalled();
    relay.onApplicationShutdown();
    await jest.advanceTimersByTimeAsync(5000);
    expect(spy).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });

  it("can be disabled by env and skips overlapping ticks", async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true";
    const { relay } = setup([]);
    relay.onModuleInit();
    expect((relay as unknown as { timer?: unknown }).timer).toBeUndefined();
    delete process.env.OUTBOX_RELAY_DISABLED;
    (relay as unknown as { running: boolean }).running = true;
    const spy = jest.spyOn(relay, "publishBatch");
    await (relay as unknown as { tick: () => Promise<void> }).tick();
    expect(spy).not.toHaveBeenCalled();
    relay.onApplicationShutdown();
  });
});

describe("DomainEventDispatcher", () => {
  class Handlers {
    seen: string[] = [];
    @OnDomainEvent("CompanyDiscovered")
    onCompany(e: DomainEvent) {
      this.seen.push(`company:${e.aggregateId}`);
    }
    notAHandler() {
      return 1;
    }
  }

  function setup(processed = false) {
    const instance = new Handlers();
    const prisma = {
      processedEvent: {
        findUnique: jest.fn().mockResolvedValue(processed ? { eventId: "x" } : null),
        create: jest.fn(),
      },
    } as unknown as PrismaService;
    const discovery = {
      getProviders: () => [{ instance }, { instance: null }, { instance: "str" }],
    } as unknown as DiscoveryService;
    const scanner = {
      getAllMethodNames: (p: object) =>
        Object.getOwnPropertyNames(p)
          .filter((n) => n !== "constructor")
          .concat(["seen"]),
    } as unknown as MetadataScanner;
    const d = new DomainEventDispatcher(discovery, scanner, new Reflector(), prisma);
    d.onModuleInit();
    return { d, instance, prisma };
  }

  it("discovers decorated handlers and records successful processing", async () => {
    const { d, instance, prisma } = setup();
    expect(d.handlerKeys("CompanyDiscovered")).toEqual(["Handlers.onCompany"]);
    expect(d.handlerKeys("Other")).toEqual([]);
    const e = createDomainEvent("CompanyDiscovered", "Company", "c1", {});
    await d.dispatch(e);
    expect(instance.seen).toEqual(["company:c1"]);
    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { eventId: e.id, handler: "Handlers.onCompany" },
    });
  });

  it("skips handlers that already processed the event (idempotent)", async () => {
    const { d, instance } = setup(true);
    await d.dispatch(createDomainEvent("CompanyDiscovered", "Company", "c1", {}));
    expect(instance.seen).toEqual([]);
  });

  it("runs the other handlers and then throws when one fails", async () => {
    const { d, prisma } = setup();
    jest
      .spyOn((d as unknown as { logger: { error: () => void } }).logger, "error")
      .mockImplementation(() => undefined);
    const ok = jest.fn();
    d.register("CompanyDiscovered", "Failing.handle", () => Promise.reject(new Error("boom")));
    d.register("CompanyDiscovered", "Ok.handle", ok);
    await expect(d.dispatch(createDomainEvent("CompanyDiscovered", "Company", "c1", {}))).rejects.toThrow(
      /Failing.handle/,
    );
    expect(ok).toHaveBeenCalled();
    expect(prisma.processedEvent.create).toHaveBeenCalledTimes(2);
    d.register("Thrower", "T.h", () => {
      throw "plain"; // eslint-disable-line @typescript-eslint/only-throw-error -- verifies non-Error throwables are handled
    });
    await expect(d.dispatch(createDomainEvent("Thrower", "X", "1", {}))).rejects.toThrow(/T.h/);
  });
});

describe("DomainEventProcessor", () => {
  it("revives the date and dispatches", async () => {
    const dispatcher = { dispatch: jest.fn() } as unknown as DomainEventDispatcher;
    const e = createDomainEvent("CompanyDiscovered", "Company", "c1", {});
    await new DomainEventProcessor(dispatcher).process({
      data: { ...e, occurredAt: e.occurredAt.toISOString() },
    } as never);
    expect(dispatcher.dispatch).toHaveBeenCalledWith({ ...e, occurredAt: e.occurredAt });
  });
});
