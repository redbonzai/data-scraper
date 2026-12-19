import { Global, Module } from "@nestjs/common";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { LlmUsageLedger, PrismaLlmUsageLedger } from "./llm-usage.ledger.js";
import { LlmClient } from "./llm.client.js";

@Global()
@Module({
  providers: [
    { provide: LlmUsageLedger, useClass: PrismaLlmUsageLedger },
    {
      provide: LlmClient,
      inject: [ProvidersConfigService, LlmUsageLedger],
      useFactory: (p: ProvidersConfigService, ledger: LlmUsageLedger) => new LlmClient(p, ledger),
    },
  ],
  exports: [LlmClient],
})
export class LlmModule {}
