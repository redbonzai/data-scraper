import type { Finding, FindingKind } from "./finding.js";

export type ExtractionStatus = "done" | "skipped" | "failed";
export type ExtractionMethod = "rules" | "llm";

export interface PageExtraction {
  id: string;
  pageId: string;
  siteId: string;
  method: ExtractionMethod;
  extractorVersion: string;
  contentHash: string;
  status: ExtractionStatus;
  reason: string | null;
  findings: Finding[];
  findingCount: number;
  extractedAt: Date;
}

export type NewPageExtraction = Omit<PageExtraction, "id" | "findingCount">;

/**
 * A page needs extracting when it never was, the last attempt did not finish (failed, or skipped because its HTML
 * was not stored then), its content changed, or the extractor was updated.
 */
export function needsExtraction(
  existing: Pick<PageExtraction, "contentHash" | "extractorVersion" | "status"> | null,
  contentHash: string,
  extractorVersion: string,
): boolean {
  return (
    !existing ||
    existing.status !== "done" ||
    existing.contentHash !== contentHash ||
    existing.extractorVersion !== extractorVersion
  );
}

/** One finding across a site's pages: the best page's version, plus every page it was seen on. */
export interface SiteFinding extends Finding {
  sources: { pageId: string; url: string; pageType: string }[];
}

const KIND_ORDER: FindingKind[] = [
  "company_name",
  "description",
  "email",
  "phone",
  "address",
  "social",
  "person",
  "job_title",
  "segment_hint",
];

/** Merges page findings into one list per site, highest confidence first within each kind. */
export function mergeSiteFindings(
  pages: { pageId: string; url: string; pageType: string; findings: Finding[] }[],
): SiteFinding[] {
  const byKey = new Map<string, SiteFinding>();
  for (const page of pages) {
    for (const f of page.findings) {
      const key = `${f.kind}\u0000${f.value}`;
      const source = { pageId: page.pageId, url: page.url, pageType: page.pageType };
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { ...f, sources: [source] });
        continue;
      }
      const best = f.confidence > prev.confidence ? f : prev;
      byKey.set(key, {
        ...best,
        data: prev.data || f.data ? { ...f.data, ...prev.data, ...best.data } : undefined,
        sources: prev.sources.some((s) => s.pageId === page.pageId)
          ? prev.sources
          : [...prev.sources, source],
      });
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      b.confidence - a.confidence ||
      a.value.localeCompare(b.value),
  );
}
