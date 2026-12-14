import { Injectable } from "@nestjs/common";
import type { DomainEvent } from "./domain-event.js";
import type { Prisma } from "./prisma-client.js";
import type { Tx } from "./prisma.service.js";

/**
 * Records domain events in the outbox. Call inside the SAME transaction as the state change
 * (Decision 0003): if the transaction rolls back, the event never exists and is never published.
 */
@Injectable()
export class OutboxService {
  async record(tx: Tx, ...events: DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    await tx.outboxEvent.createMany({
      data: events.map((e) => ({
        id: e.id,
        name: e.name,
        aggregateType: e.aggregateType,
        aggregateId: e.aggregateId,
        payload: e.payload as Prisma.InputJsonValue,
        occurredAt: e.occurredAt,
      })),
    });
  }
}
