import { BullModule } from "@nestjs/bullmq";
import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.schema.js";
import { DOMAIN_EVENTS_QUEUE } from "../database/domain-event.js";
import { redisConnectionFromUrl } from "./redis-connection.js";

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisConnectionFromUrl(config.get("REDIS_URL", { infer: true })),
        prefix: config.get("QUEUE_PREFIX", { infer: true }),
      }),
    }),
    BullModule.registerQueue({ name: DOMAIN_EVENTS_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
