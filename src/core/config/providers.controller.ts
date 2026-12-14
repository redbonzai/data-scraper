import { Controller, Get } from "@nestjs/common";
import { LocationListsService } from "./location-lists.service.js";
import { ProvidersConfigService, type ProviderStatus } from "./providers-config.service.js";

@Controller({ path: "config/providers", version: "1" })
export class ProvidersController {
  constructor(private readonly providers: ProvidersConfigService) {}

  /** Which providers are enabled and whether their keys are set. Never returns key values. */
  @Get()
  list(): ProviderStatus[] {
    return this.providers.status();
  }
}

export interface LocationListSummary {
  name: string;
  count: number;
}

@Controller({ path: "config/location-lists", version: "1" })
export class LocationListsController {
  constructor(private readonly lists: LocationListsService) {}

  /** Named location lists from config/locations, for search profiles. */
  @Get()
  list(): LocationListSummary[] {
    return this.lists.names().map((name) => ({ name, count: this.lists.resolve(name).length }));
  }
}
