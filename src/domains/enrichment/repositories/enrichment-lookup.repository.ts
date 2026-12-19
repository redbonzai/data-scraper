export interface EnrichmentLookupRecord {
  provider: string;
  kind: "people_search" | "reveal" | "organization" | "organization_jobs";
  key: string;
  result: unknown;
  credits: number;
  runId: string | null;
}

export abstract class EnrichmentLookupRepository {
  /** The newest lookup of this kind and key made since `since`, if any. */
  abstract findSince(
    provider: string,
    kind: string,
    key: string,
    since: Date,
  ): Promise<{ result: unknown; createdAt: Date } | null>;
  abstract record(l: EnrichmentLookupRecord, at: Date): Promise<void>;
  abstract creditsSince(provider: string, since: Date): Promise<number>;
  abstract creditsByRunSince(provider: string, since: Date): Promise<{ runId: string; credits: number }[]>;
}
