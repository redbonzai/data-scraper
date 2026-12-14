import { Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { DomainEventDispatcher } from "./domain-event-dispatcher.service.js";
import { DomainEventProcessor } from "./domain-event.processor.js";
import { OutboxRelayService } from "./outbox-relay.service.js";

/** Worker-only: relays the outbox to BullMQ and dispatches events to @OnDomainEvent handlers. */
@Module({
  imports: [DiscoveryModule],
  providers: [OutboxRelayService, DomainEventDispatcher, DomainEventProcessor],
  exports: [OutboxRelayService, DomainEventDispatcher],
})
export class EventsModule {}
