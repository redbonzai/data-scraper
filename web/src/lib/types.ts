// Types mirror schemas in docs/api/openapi.yaml. Keep them in sync when the contract changes.
export interface Health {
  status: "ok" | "degraded";
  version?: string;
  checks: { database: "up" | "down"; redis: "up" | "down"; storage?: "up" | "down" | "disabled" };
}

export interface PaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  pictureUrl: string | null;
  superAdmin: boolean;
  lastSignInAt: string | null;
  createdAt: string;
}

export interface Me {
  user: AdminUser;
  sessionExpiresAt: string;
}

export type AccessRuleKind = "domain" | "email";
export type AccessRuleSource = "config" | "env" | "ui";

export interface AccessRule {
  id: string;
  kind: AccessRuleKind;
  value: string;
  superAdmin: boolean;
  active: boolean;
  note: string | null;
  source: AccessRuleSource;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  connector: string;
  enabled: boolean;
  configVersion: number;
  configHash: string;
  segments: string[];
  regions: { code: string; enabled: boolean; personalData: "full" | "generic_inboxes_only" }[];
  loadedAt: string;
}

export interface ProjectConfigVersion {
  version: number;
  hash: string;
  loadedAt: string;
  yaml: string;
  diff: string | null;
}

export interface ReloadResult {
  loaded: { slug: string; version: number; changed: boolean }[];
  rejected: { file: string; errors: string[] }[];
}

export interface ProviderStatus {
  category: string;
  name: string;
  enabled: boolean;
  default: boolean;
  keyConfigured: boolean;
}

export interface AuditEntry {
  id: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface SearchProfile {
  id: string;
  projectSlug: string;
  name: string;
  source: "config" | "ui";
  queries: string[];
  locations: string[];
  locationSource: string;
  segments: string[];
  excludeDomains: string[];
  provider: string | null;
  schedule: string | null;
  scheduleActive: boolean;
  nextRunAt: string | null;
  maxResultsPerQuery: number;
  freshnessDays: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SearchRunStatus = "queued" | "running" | "completed" | "stopped_budget" | "failed";

export interface SearchRun {
  id: string;
  profileId: string;
  projectSlug: string;
  profileName: string;
  status: SearchRunStatus;
  trigger: "manual" | "schedule";
  requestedBy: string | null;
  queriesPlanned: number;
  queriesExecuted: number;
  queriesSkippedFresh: number;
  hits: number;
  hitsAccepted: number;
  costUsd: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  createdAt: string;
}

export type HitDecision = "accepted" | "below_threshold" | "excluded" | "listing" | "duplicate";

export interface SearchHit {
  id: string;
  runId: string;
  query: string;
  location: string | null;
  rank: number;
  url: string;
  title: string | null;
  snippet: string | null;
  domain: string;
  score: number;
  decision: HitDecision;
  reasons: string[];
}

export interface LocationListSummary {
  name: string;
  count: number;
}

export type SiteStatus = "pending" | "crawling" | "done" | "blocked" | "error";
export type RobotsDecision = "allowed" | "partially_disallowed" | "disallowed" | "unknown";

export interface Site {
  id: string;
  domain: string;
  status: SiteStatus;
  robotsDecision: RobotsDecision;
  crawlDelaySeconds: number | null;
  pagesFetched: number;
  lastCrawledAt: string | null;
  blockedReason: string | null;
  lastError: string | null;
  companyId: string | null;
  projects: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Page {
  id: string;
  siteId: string;
  url: string;
  pageType: "home" | "contact" | "about" | "careers" | "team" | "locations" | "other";
  httpStatus: number;
  contentHash: string;
  bytes: number;
  title: string | null;
  rendered: boolean;
  fetchedAt: string;
  rawHtmlUrl: string | null;
}

export type FindingKind =
  | "company_name"
  | "description"
  | "email"
  | "phone"
  | "address"
  | "social"
  | "job_title"
  | "person"
  | "segment_hint";

export interface Finding {
  kind: FindingKind;
  value: string;
  data?: Record<string, unknown> | null;
  confidence: number;
  evidence: string;
  method: string;
  sources: { pageId: string; url: string; pageType: string }[];
}

export interface SiteFindings {
  siteId: string;
  domain: string;
  pages: {
    pageId: string;
    url: string;
    pageType: string;
    status: "pending" | "done" | "skipped" | "failed";
    reason: string | null;
    findingCount: number;
    extractedAt: string | null;
  }[];
  findings: Finding[];
}

export type Segment = "smb_employer" | "staffing_agency" | "enterprise" | "unknown";

export interface Provenance {
  pageId: string | null;
  url: string | null;
  source: string;
  confidence: number;
  evidence: string | null;
  observedAt: string;
}

export interface CompanySummary {
  id: string;
  name: string;
  domain: string | null;
  segment: Segment;
  country: string | null;
  city: string | null;
  region: string | null;
  personalData: "full" | "generic_inboxes_only";
  hasEmail: boolean;
  hasPhone: boolean;
  hiring: boolean;
  pipelineStage: string | null;
  projects: string[];
  firstFoundAt: string;
}

export interface ContactPoint {
  id: string;
  type: "email" | "phone" | "linkedin" | "facebook" | "instagram" | "x" | "youtube" | "tiktok" | "website";
  value: string;
  role: string | null;
  verified: boolean;
  suppressed: boolean;
  confidence: number;
  contactId: string | null;
  provenance: Provenance[];
}

export interface ContactSummary {
  id: string;
  companyId: string;
  companyName: string;
  name: string;
  title: string | null;
  country: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  suppressed: boolean;
}

export interface Company extends CompanySummary {
  description: string | null;
  lastExtractedAt: string | null;
  locations: {
    id: string;
    line1: string | null;
    line2: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string;
    isHq: boolean;
  }[];
  contactPoints: ContactPoint[];
  hiringSignals: {
    id: string;
    roleTitle: string;
    pageId: string | null;
    url: string | null;
    firstSeenAt: string;
    lastSeenAt: string;
  }[];
  contacts: ContactSummary[];
  sources: { kind: string; ref: string; at: string }[];
}

export type SuppressionKind = "email" | "phone" | "domain";

export interface Suppression {
  id: string;
  kind: SuppressionKind;
  value: string;
  reason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface BackfillPlan {
  sites: number;
  crawl: number;
  read: number;
  upToDate: number;
  inProgress: number;
  blocked: number;
  storageEnabled: boolean;
}

export interface BackfillResult extends BackfillPlan {
  queuedCrawls: number;
  queuedReads: number;
}

export type SourceTermsStatus = "unreviewed" | "restricted" | "allowed";

export interface TargetSource {
  id: string;
  projectSlug: string;
  origin: "config" | "ui";
  name: string;
  kind: "employer" | "job_board";
  url: string;
  companyName: string | null;
  companyDomain: string | null;
  countries: string[];
  locations: string[];
  keywords: string[];
  schedule: string | null;
  active: boolean;
  adapter: { type: string; [k: string]: unknown } | null;
  adapterPinned: boolean;
  termsStatus: SourceTermsStatus;
  termsUrl: string | null;
  termsNote: string | null;
  termsBy: string | null;
  termsAt: string | null;
  support: "pending" | "supported" | "unsupported";
  supportReason: string | null;
  robots: RobotsDecision;
  hasPostedDate: boolean | null;
  surveyedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DirectedRun {
  id: string;
  sourceId: string;
  sourceName: string;
  projectSlug: string;
  status: SearchRunStatus;
  trigger: "manual" | "schedule";
  requestedBy: string | null;
  pagesFetched: number;
  apiRequests: number;
  found: number;
  fresh: number;
  undated: number;
  stale: number;
  notRelevant: number;
  unchanged: number;
  blockedRobots: number;
  note: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export type Freshness = "fresh" | "undated" | "stale";

/** Where a posting was read (Decision 0018). */
export type JobOrigin = "directed" | "company_site" | "job_board" | "apollo";

export interface JobPosting {
  id: string;
  projectSlug: string;
  sourceId: string | null;
  sourceName: string;
  origin: JobOrigin;
  externalId: string;
  url: string;
  title: string;
  companyName: string | null;
  companyDomain: string | null;
  companyId: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postedOn: string | null;
  sourceUpdatedOn: string | null;
  freshness: Freshness;
  employmentType: string | null;
  excerpt: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  score: number;
  adapter: string;
  runId: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  /** Who to contact about the posting (Task 5.3); null until looked up. */
  hiringContact: HiringContact | null;
}

export type HiringContactSource = "posting" | "site" | "enrichment" | "inbox";

export interface HiringContact {
  postingId: string;
  status: "found" | "none";
  source: HiringContactSource | null;
  name: string | null;
  title: string | null;
  email: string | null;
  emailStatus: string | null;
  phone: string | null;
  companyId: string | null;
  contactId: string | null;
  reason: string | null;
  credits: number;
  steps: string[];
  resolvedAt: string;
}

export interface EnrichmentUsage {
  provider: string;
  enabled: boolean;
  configured: boolean;
  usingFake: boolean;
  creditsPerMonth: number;
  usedThisMonth: number;
  remaining: number;
  monthStart: string;
  byRun: { runId: string; credits: number }[];
}

export type OutreachVariant = "A" | "B";
export type OutreachDraftStatus =
  "pending" | "approved" | "rejected" | "sending" | "sent" | "failed" | "cancelled";
export type CallOutcome = "spoke" | "left_message" | "not_interested" | "do_not_call";

export interface OutreachJob {
  id: string;
  title: string;
  city: string | null;
  state: string | null;
  postedOn: string | null;
  url: string;
}

export interface OutreachCampaignInput {
  name: string;
  senderEmail: string;
  subjectTemplate: string;
  bodyTemplate: string;
  salesCopy: string;
  mediaKitUrl: string;
  dailyCap: number;
  sendDays: number[];
  sendStartHour: number;
  sendEndHour: number;
}

export interface OutreachCampaign extends OutreachCampaignInput {
  id: string;
  projectSlug: string;
  senderName: string;
  mode: "approval" | "automatic";
  status: "draft" | "active" | "paused";
  abTestActive: boolean;
  abWinner: OutreachVariant | null;
  pausedReason: string | null;
  automaticSince: string | null;
  automaticBy: string | null;
  generation: OutreachGeneration | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    sending: number;
    sent: number;
    failed: number;
    cancelled: number;
    replied: number;
    bounced: number;
    unsubscribed: number;
    clicked: number;
    calls: number;
    callsDone: number;
  };
}

export interface OutreachGeneration {
  status: "queued" | "running" | "done" | "failed";
  requestedBy: string | null;
  requestedAt: string;
  finishedAt: string | null;
  result: GenerateDraftsResult | null;
  error: string | null;
}

export interface OutreachMailbox {
  id: string;
  email: string;
  status: "connected" | "needs_reconnect" | "disconnected";
  scopes: string[];
  connectedBy: string | null;
  connectedAt: string | null;
  lastSentAt: string | null;
  lastSyncAt: string | null;
  lastSummaryDay: string | null;
  lastError: string | null;
}

export interface OutreachSender {
  email: string;
  name: string;
  projects: string[];
  mailbox: OutreachMailbox | null;
}

export interface OutreachMailboxes {
  sendingEnabled: boolean;
  fake: boolean;
  senders: OutreachSender[];
}

export interface GenerateDraftsResult {
  created: number;
  calls: number;
  skipped: Record<string, number>;
  paragraphFallbacks: number;
  autoApproved: number;
}

export interface OutreachDraft {
  id: string;
  campaignId: string;
  campaignName: string;
  senderEmail: string;
  senderName: string;
  companyId: string | null;
  companyName: string;
  companyDomain: string | null;
  contactEmail: string;
  contactName: string | null;
  contactTitle: string | null;
  contactSource: string;
  jobs: OutreachJob[];
  variant: OutreachVariant;
  personalParagraph: string | null;
  paragraphFallback: boolean;
  subject: string;
  body: string;
  text: string;
  status: OutreachDraftStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
  sentAt: string | null;
  repliedAt: string | null;
  bouncedAt: string | null;
  complainedAt: string | null;
  unsubscribedAt: string | null;
  lastError: string | null;
  mediaKitClicks: number;
  createdAt: string;
}

export interface OutreachCall {
  id: string;
  campaignId: string;
  companyId: string | null;
  companyName: string;
  phone: string;
  contactName: string | null;
  contactTitle: string | null;
  jobs: OutreachJob[];
  talkingPoints: string;
  outcome: CallOutcome | null;
  notes: string | null;
  calledBy: string | null;
  calledAt: string | null;
}

export interface OutreachVariantStats {
  drafts: number;
  approved: number;
  sent: number;
  replied: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  replyRate: number | null;
}

export interface OutreachResults {
  A: OutreachVariantStats;
  B: OutreachVariantStats;
  replyRateDifference: number | null;
  moreSendsNeeded: number | null;
  abTestActive: boolean;
  abWinner: OutreachVariant | null;
}

export interface OutreachAutomaticReadiness {
  ready: boolean;
  reasons: string[];
  personApprovedSends: number;
  minApprovedSends: number;
  rates: { bounce: number | null; reply: number | null; unsubscribe: number | null };
  stats: { sent: number; bounced: number; replied: number; unsubscribed: number };
}

export interface JobSourceLine {
  name: string;
  kind: Exclude<JobOrigin, "directed">;
  status: "read" | "partial" | "failed" | "unsupported" | "nothing";
  found: number;
  kept: number;
  note: string | null;
}

export interface CompanyJobRead {
  projectSlug: string;
  domain: string;
  siteId: string | null;
  status: "done" | "no_jobs" | "failed";
  sources: JobSourceLine[];
  found: number;
  kept: number;
  closed: number;
  note: string | null;
  readAt: string;
}

export interface CompanyJobs {
  read: CompanyJobRead | null;
  postings: Paginated<JobPosting>;
}

export interface CreditEstimate {
  credits: number;
  creditsPerMonth: number;
  usedThisMonth: number;
  remaining: number;
  available: boolean;
  reason: string | null;
  usingFake: boolean;
}

export interface ApolloJobsResult {
  found: number;
  kept: number;
  credits: number;
  read: CompanyJobRead;
}
