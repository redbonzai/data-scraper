export { ComplianceModule } from "./compliance.module.js";
export { SuppressionsService } from "./services/suppressions.service.js";
export {
  decidePolicy,
  regionOf,
  type PersonalDataPolicy,
  type PolicyDecision,
  type RegionSetting,
} from "./domain/region-policy.js";
export { SuppressionMatcher, type Suppression, type SuppressionKind } from "./domain/suppression.js";
export { SUPPRESSION_ADDED, type SuppressionAddedPayload } from "./events/compliance.events.js";
