import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ExtractionService, type SiteFindings } from "../services/extraction.service.js";

@Controller({ version: "1" })
export class ExtractionController {
  constructor(private readonly extraction: ExtractionService) {}

  @Get("sites/:id/findings")
  findings(@Param("id", ParseUUIDPipe) id: string): Promise<SiteFindings> {
    return this.extraction.siteFindings(id);
  }

  @Post("sites/:id/extract")
  @HttpCode(200)
  extract(@Param("id", ParseUUIDPipe) id: string): Promise<SiteFindings> {
    return this.extraction.extractSite(id);
  }
}
