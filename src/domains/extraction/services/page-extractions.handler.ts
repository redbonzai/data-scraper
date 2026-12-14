import { Injectable } from "@nestjs/common";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { PAGE_FETCHED, type PageFetchedPayload } from "@domains/crawling";
import { ExtractionService } from "./extraction.service.js";

/** Worker only: every fetched page is extracted as soon as it is stored. */
@Injectable()
export class PageExtractionsHandler {
  constructor(private readonly extraction: ExtractionService) {}

  @OnDomainEvent(PAGE_FETCHED)
  async onPageFetched(event: DomainEvent<PageFetchedPayload>): Promise<void> {
    const p = event.payload;
    await this.extraction.extractPage({
      pageId: p.pageId,
      siteId: p.siteId,
      domain: p.domain,
      url: p.url,
      pageType: p.pageType,
      contentHash: p.contentHash,
      storageKey: p.storageKey,
    });
  }
}
