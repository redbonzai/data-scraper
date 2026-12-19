export { DiscoveryModule, DiscoveryWorkerModule } from "./discovery.module.js";
export { SearchProfilesService, type SearchProfileView } from "./services/search-profiles.service.js";
export { SearchRunsService } from "./services/search-runs.service.js";
export {
  SEARCH_HIT_ACCEPTED,
  type SearchHitAcceptedPayload,
  JOB_LISTING_FOUND,
  type JobListingFoundPayload,
  JOB_POSTING_FOUND,
  type JobPostingFoundPayload,
  SEARCH_PROFILE_CHANGED,
  type SearchProfileChangedPayload,
} from "./events/discovery.events.js";
export {
  freshWindow,
  freshnessOf,
  postedDay,
  type Freshness,
  type FreshWindow,
} from "./domain/posting-dates.js";
export {
  canonicalJobUrl,
  countryCode,
  excerptOf,
  genericContactOnly,
  jobPostingFromPage,
  jobPostingsFromHtml,
  normalizeCompany,
  postingContact,
  scorePosting,
  stateCode,
  type PostingContact,
  type RawPosting,
  type TitleRules,
} from "./domain/posting.js";
export { detectJobBoard, neverReadForJobs, type DetectedJobBoard } from "./domain/job-boards.js";
export { JobSourceDetector } from "./services/job-source-detector.service.js";
export { JobSourceRegistry } from "./adapters/job-source.registry.js";
export { JobSourceError, type JobSourceContext, type JobSourceItem } from "./adapters/job-source.port.js";
