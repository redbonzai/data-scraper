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
