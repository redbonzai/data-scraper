import { SetMetadata } from "@nestjs/common";

export const DOMAIN_EVENT_HANDLER = Symbol("DOMAIN_EVENT_HANDLER");

/**
 * Marks a provider method as a handler for a domain event. Handlers must be idempotent:
 * the dispatcher records (event id, handler) in processed_events and skips repeats.
 */
export const OnDomainEvent = (eventName: string): MethodDecorator =>
  SetMetadata(DOMAIN_EVENT_HANDLER, eventName);
