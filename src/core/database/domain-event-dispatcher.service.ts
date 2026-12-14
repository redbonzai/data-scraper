import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { DiscoveryService, MetadataScanner, Reflector } from "@nestjs/core";
import type { DomainEvent } from "./domain-event.js";
import { DOMAIN_EVENT_HANDLER } from "./on-domain-event.decorator.js";
import { PrismaService } from "./prisma.service.js";

type Handler = { key: string; fn: (event: DomainEvent) => Promise<void> | void };

/** Finds @OnDomainEvent handlers at startup and dispatches events to them exactly once per handler. */
@Injectable()
export class DomainEventDispatcher implements OnModuleInit {
  private readonly logger = new Logger(DomainEventDispatcher.name);
  private readonly handlers = new Map<string, Handler[]>();

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    for (const wrapper of this.discovery.getProviders()) {
      const instance: unknown = wrapper.instance;
      if (!instance || typeof instance !== "object") continue;
      const proto = Object.getPrototypeOf(instance) as object;
      for (const method of this.scanner.getAllMethodNames(proto)) {
        const fn = (instance as Record<string, unknown>)[method];
        if (typeof fn !== "function") continue;
        const name = this.reflector.get<string | undefined>(DOMAIN_EVENT_HANDLER, fn as () => void);
        if (!name) continue;
        this.register(
          name,
          `${instance.constructor.name}.${method}`,
          (fn as (e: DomainEvent) => Promise<void>).bind(instance),
        );
      }
    }
  }

  register(eventName: string, key: string, fn: Handler["fn"]): void {
    const list = this.handlers.get(eventName) ?? [];
    list.push({ key, fn });
    this.handlers.set(eventName, list);
  }

  handlerKeys(eventName: string): string[] {
    return (this.handlers.get(eventName) ?? []).map((h) => h.key);
  }

  /** Runs every handler that has not yet processed this event. Throws if any handler fails (job retries). */
  async dispatch(event: DomainEvent): Promise<void> {
    const failures: string[] = [];
    for (const handler of this.handlers.get(event.name) ?? []) {
      const done = await this.prisma.processedEvent.findUnique({
        where: { eventId_handler: { eventId: event.id, handler: handler.key } },
      });
      if (done) continue;
      try {
        await handler.fn(event);
        await this.prisma.processedEvent.create({ data: { eventId: event.id, handler: handler.key } });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`${handler.key} failed for ${event.name} ${event.id}: ${message}`);
        failures.push(handler.key);
      }
    }
    if (failures.length) throw new Error(`Domain event ${event.id} failed in: ${failures.join(", ")}`);
  }
}
