import type { Tx } from "@core/database";
import type { ExtractionMethod, NewPageExtraction, PageExtraction } from "../domain/extraction.js";

export abstract class ExtractionRepository {
  abstract find(pageId: string, method: ExtractionMethod): Promise<PageExtraction | null>;
  /** Insert or replace the extraction for (page, method). */
  abstract save(e: NewPageExtraction, tx: Tx): Promise<PageExtraction>;
  abstract listBySite(siteId: string, method?: ExtractionMethod): Promise<PageExtraction[]>;
}
