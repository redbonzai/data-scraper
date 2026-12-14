import { Global, Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { join, resolve } from "node:path";
import { validateEnv, type Env } from "./env.schema.js";
import { providersConfigSchema } from "./providers.schema.js";
import { PROVIDERS_CONFIG, ProvidersConfigService } from "./providers-config.service.js";
import { LOCATION_LISTS, LocationListsService } from "./location-lists.service.js";
import { loadLocationLists } from "./location-lists.js";
import { loadYamlFile } from "./yaml-loader.js";
import { LocationListsController, ProvidersController } from "./providers.controller.js";

/** Environment (Zod) + config/providers.yaml + config/locations/*.yaml. Startup fails closed on any invalid value. */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
      // Tests load .env themselves (test/helpers/setup-env.ts) so per-test overrides win.
      ignoreEnvFile: process.env.NODE_ENV === "test",
    }),
  ],
  providers: [
    {
      provide: PROVIDERS_CONFIG,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        loadYamlFile(
          join(resolve(config.get("CONFIG_DIR", { infer: true })), "providers.yaml"),
          providersConfigSchema,
        ),
    },
    ProvidersConfigService,
    {
      provide: LOCATION_LISTS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        loadLocationLists(resolve(config.get("CONFIG_DIR", { infer: true }))),
    },
    LocationListsService,
  ],
  exports: [ProvidersConfigService, LocationListsService],
})
export class CoreConfigModule {}

/** HTTP surface for provider status (API process only). */
@Module({ controllers: [ProvidersController, LocationListsController] })
export class ConfigHttpModule {}
