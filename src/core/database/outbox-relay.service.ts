import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, type DomainEvent } from "./domain-event.js";
import { PrismaService } from "./prisma.service.js";

interface OutboxRow {
  id: string;
  name: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
}

export const RELAY_BATCH_SIZE = 100;
export const RELAY_INTERVAL_MS = 1000;
export const RELAY_MAX_ATTEMPTS = 20;

/**
 * Publishes unpublished outbox rows to BullMQ (runs in the worker process).
 * Rows are claimed with FOR UPDATE SKIP LOCKED so several workers never publish the same row twice;
 * the BullMQ jobId is the event id, so a crash between "added" and "marked" cannot duplicate a job.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(DOMAIN_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  onModuleInit(): void {
    if (process.env.OUTBOX_RELAY_DISABLED === "true") return;
    this.timer = setInterval(() => void this.tick(), RELAY_INTERVAL_MS);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Publishes one batch. Returns the number of events published. */
  async publishBatch(limit = RELAY_BATCH_SIZE): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, name, aggregate_type, aggregate_id, payload, occurred_at
        FROM outbox_events
        WHERE published_at IS NULL AND attempts < ${RELAY_MAX_ATTEMPTS}
        ORDER BY occurred_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`;
      let published = 0;
      for (const row of rows) {
        const event: DomainEvent = {
          id: row.id,
          name: row.name,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          occurredAt: row.occurred_at,
          payload: row.payload,
        };
        try {
          await this.queue.add(event.name, event, {
            jobId: event.id,
            attempts: 5,
            backoff: { type: "exponential", delay: 2000 },
            removeOnComplete: 1000,
            removeOnFail: false,
          });
          await tx.outboxEvent.update({ where: { id: row.id }, data: { publishedAt: new Date() } });
          published++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Outbox publish failed for ${row.id}: ${message}`);
          await tx.outboxEvent.update({
            where: { id: row.id },
            data: { attempts: { increment: 1 }, lastError: message },
          });
        }
      }
      return published;
    });
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while ((await this.publishBatch()) === RELAY_BATCH_SIZE) {
        /* drain */
      }
    } catch (err) {
      this.logger.error(`Outbox relay tick failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
