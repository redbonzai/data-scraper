import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import type { PaginatedResult } from "@core/types";
import type { Site } from "../domain/site.js";
import { ListSitesQuery, PagesQuery } from "../dto/crawling.dto.js";
import { SitesService, type PageView } from "../services/sites.service.js";

@Controller({ version: "1" })
export class SitesController {
  constructor(private readonly sites: SitesService) {}

  @Get("sites")
  list(@Query() q: ListSitesQuery): Promise<PaginatedResult<Site>> {
    const { page, pageSize, ...filter } = q;
    return this.sites.list(filter, page, pageSize);
  }

  @Get("sites/:id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<Site> {
    return this.sites.get(id);
  }

  @Get("sites/:id/pages")
  pages(@Param("id", ParseUUIDPipe) id: string, @Query() q: PagesQuery): Promise<PaginatedResult<PageView>> {
    return this.sites.pages(id, q.page, q.pageSize);
  }

  @Get("pages/:id")
  page(@Param("id", ParseUUIDPipe) id: string): Promise<PageView> {
    return this.sites.page(id);
  }
}
