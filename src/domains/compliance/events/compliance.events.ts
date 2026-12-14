import { createDomainEvent, type DomainEvent } from "@core/database";
import type { SuppressionKind } from "../domain/suppression.js";

export const SUPPRESSION_ADDED = "SuppressionAdded";
export type SuppressionAddedPayload = { suppressionId: string; kind: SuppressionKind; value: string };

export function suppressionAdded(p: SuppressionAddedPayload, at: Date): DomainEvent<SuppressionAddedPayload> {
  return createDomainEvent(SUPPRESSION_ADDED, "Suppression", p.suppressionId, p, at);
}
