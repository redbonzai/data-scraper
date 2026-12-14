import { Injectable } from "@nestjs/common";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { SUPPRESSION_ADDED, type SuppressionAddedPayload } from "@domains/compliance";
import { FINDINGS_EXTRACTED, type FindingsExtractedPayload } from "@domains/extraction";
import { LeadsService } from "./leads.service.js";

/** Worker only: keeps companies in step with extraction and the suppression list. */
@Injectable()
export class LeadsHandlers {
  constructor(private readonly leads: LeadsService) {}

  @OnDomainEvent(FINDINGS_EXTRACTED)
  async onFindingsExtracted(event: DomainEvent<FindingsExtractedPayload>): Promise<void> {
    await this.leads.rebuildFromSite(event.payload.siteId);
  }

  @OnDomainEvent(SUPPRESSION_ADDED)
  async onSuppressionAdded(event: DomainEvent<SuppressionAddedPayload>): Promise<void> {
    await this.leads.applySuppression(event.payload.kind, event.payload.value);
  }
}
