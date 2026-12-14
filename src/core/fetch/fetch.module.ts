import { Global, Module } from "@nestjs/common";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { PoliteFetchService } from "./polite-fetch.service.js";

@Global()
@Module({
  providers: [
    {
      provide: PoliteFetchService,
      inject: [ProvidersConfigService],
      useFactory: (p: ProvidersConfigService) => new PoliteFetchService(p),
    },
  ],
  exports: [PoliteFetchService],
})
export class FetchModule {}
