import { Controller, Get } from "@nestjs/common";
import { EnrichmentService, type EnrichmentUsage } from "../services/enrichment.service.js";

@Controller({ path: "enrichment", version: "1" })
export class EnrichmentController {
  constructor(private readonly enrichment: EnrichmentService) {}

  /** Credits spent this month against the cap in providers.yaml, and which directed runs spent them. */
  @Get("usage")
  usage(): Promise<EnrichmentUsage> {
    return this.enrichment.usage();
  }
}
