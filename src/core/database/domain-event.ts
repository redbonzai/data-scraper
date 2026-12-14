import { randomUUID } from "node:crypto";

/** Canonical domain event (docs/agent/standards/common/canonical-types.md). */
export interface DomainEvent<P = Record<string, unknown>> {
  readonly id: string;
  readonly name: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly occurredAt: Date;
  readonly payload: P;
}

export function createDomainEvent<P extends Record<string, unknown>>(
  name: string,
  aggregateType: string,
  aggregateId: string,
  payload: P,
  now: Date = new Date(),
): DomainEvent<P> {
  if (!/^[A-Z][A-Za-z]+$/.test(name)) throw new Error(`Domain event name must be PascalCase: ${name}`);
  return { id: randomUUID(), name, aggregateType, aggregateId, occurredAt: now, payload };
}

/** Queue that carries domain events from the outbox relay to handlers. */
export const DOMAIN_EVENTS_QUEUE = "domain-events";
