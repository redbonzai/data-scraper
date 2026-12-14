import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { StorageService } from "./storage.service.js";

@Global()
@Module({
  providers: [
    {
      provide: StorageService,
      inject: [ConfigService],
      useFactory: (c: ConfigService) => new StorageService(c as never),
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
