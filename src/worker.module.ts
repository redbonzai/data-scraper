import { Module } from "@nestjs/common";
import { CoreModule } from "./core/core.module.js";
import { EventsModule } from "./core/database/events.module.js";
import { DOMAIN_MODULES, WORKER_MODULES } from "./domain-modules.js";

/** Worker entry point: outbox relay, domain-event dispatch and queue processors (search runs, crawls). No HTTP. */
@Module({ imports: [CoreModule, EventsModule, ...DOMAIN_MODULES, ...WORKER_MODULES] })
export class WorkerModule {}
