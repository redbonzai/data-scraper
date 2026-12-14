import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { Job } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, type DomainEvent } from "./domain-event.js";
import { DomainEventDispatcher } from "./domain-event-dispatcher.service.js";

/** BullMQ consumer for domain events (worker process only). */
@Processor(DOMAIN_EVENTS_QUEUE)
export class DomainEventProcessor extends WorkerHost {
  constructor(private readonly dispatcher: DomainEventDispatcher) {
    super();
  }

  async process(job: Job<DomainEvent>): Promise<void> {
    const event = { ...job.data, occurredAt: new Date(job.data.occurredAt) };
    await this.dispatcher.dispatch(event);
  }
}
