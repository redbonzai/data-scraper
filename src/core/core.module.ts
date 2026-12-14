import { Module } from "@nestjs/common";
import { AuditModule } from "./audit/audit.module.js";
import { CoreConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { FetchModule } from "./fetch/fetch.module.js";
import { LlmModule } from "./llm/llm.module.js";
import { LoggingModule } from "./logging/logging.module.js";
import { QueueModule } from "./queue/queue.module.js";
import { StorageModule } from "./storage/storage.module.js";

/** Every @Global core capability, shared by the API and the worker entry points. */
@Module({
  imports: [
    CoreConfigModule,
    LoggingModule,
    DatabaseModule,
    QueueModule,
    StorageModule,
    FetchModule,
    LlmModule,
    AuditModule,
  ],
})
export class CoreModule {}
