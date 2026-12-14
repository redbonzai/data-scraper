import { Global, Module } from "@nestjs/common";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { LlmClient } from "./llm.client.js";

@Global()
@Module({
  providers: [
    {
      provide: LlmClient,
      inject: [ProvidersConfigService],
      useFactory: (p: ProvidersConfigService) => new LlmClient(p),
    },
  ],
  exports: [LlmClient],
})
export class LlmModule {}
