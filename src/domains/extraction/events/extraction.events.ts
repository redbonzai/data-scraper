import { createDomainEvent, type DomainEvent } from "@core/database";
import type { ExtractionMethod, ExtractionStatus } from "../domain/extraction.js";

export const FINDINGS_EXTRACTED = "FindingsExtracted";
export type FindingsExtractedPayload = {
  siteId: string;
  pageId: string;
  domain: string;
  method: ExtractionMethod;
  status: ExtractionStatus;
  findingCount: number;
};

export function findingsExtracted(
  p: FindingsExtractedPayload,
  at: Date,
): DomainEvent<FindingsExtractedPayload> {
  return createDomainEvent(FINDINGS_EXTRACTED, "Page", p.pageId, p, at);
}
