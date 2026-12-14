import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { OutboxService, TransactionRunner } from "@core/database";
import { StorageService } from "@core/storage";
import { SitesService, type PageType } from "@domains/crawling";
import { findingsExtracted } from "../events/extraction.events.js";
import { EXTRACTION_CLOCK, EXTRACTION_REPOSITORY } from "../extraction.tokens.js";
import { defaultCountryFor, extractRules } from "../domain/extract-rules.js";
import {
  mergeSiteFindings,
  needsExtraction,
  type PageExtraction,
  type SiteFinding,
} from "../domain/extraction.js";
import { RULES_EXTRACTOR_VERSION, type Finding } from "../domain/finding.js";
import { ExtractionRepository } from "../repositories/extraction.repository.js";

export interface PageInput {
  pageId: string;
  siteId: string;
  domain: string;
  url: string;
  pageType: PageType;
  contentHash: string;
  storageKey: string | null;
}

export interface SiteFindings {
  siteId: string;
  domain: string;
  pages: {
    pageId: string;
    url: string;
    pageType: PageType;
    status: string;
    reason: string | null;
    findingCount: number;
    extractedAt: Date | null;
  }[];
  findings: SiteFinding[];
}

/** Reads stored page HTML and records rule-based findings with evidence. Same page + same version → no work. */
@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  constructor(
    @Inject(EXTRACTION_REPOSITORY) private readonly extractions: ExtractionRepository,
    private readonly sites: SitesService,
    private readonly storage: StorageService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    @Optional() @Inject(EXTRACTION_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async extractPage(page: PageInput, opts: { force?: boolean } = {}): Promise<PageExtraction> {
    const existing = await this.extractions.find(page.pageId, "rules");
    if (existing && !opts.force && !needsExtraction(existing, page.contentHash, RULES_EXTRACTOR_VERSION))
      return existing;

    let findings: Finding[] = [];
    let status: PageExtraction["status"] = "done";
    let reason: string | null = null;
    if (!page.storageKey || !this.storage.enabled) {
      status = "skipped";
      reason = "The page's HTML was not stored (object storage was off when it was crawled).";
    } else {
      try {
        const html = await this.storage.getText(page.storageKey);
        findings = extractRules(html, {
          url: page.url,
          pageType: page.pageType,
          siteDomain: page.domain,
          defaultCountry: defaultCountryFor(page.domain),
        });
      } catch (err) {
        status = "failed";
        reason = err instanceof Error ? err.message.slice(0, 500) : String(err);
        this.logger.warn(`Extraction failed for page ${page.pageId}: ${reason}`);
      }
    }

    const at = this.now();
    return this.tx.run(async (tx) => {
      const saved = await this.extractions.save(
        {
          pageId: page.pageId,
          siteId: page.siteId,
          method: "rules",
          extractorVersion: RULES_EXTRACTOR_VERSION,
          contentHash: page.contentHash,
          status,
          reason,
          findings,
          extractedAt: at,
        },
        tx,
      );
      await this.outbox.record(
        tx,
        findingsExtracted(
          {
            siteId: page.siteId,
            pageId: page.pageId,
            domain: page.domain,
            method: "rules",
            status,
            findingCount: findings.length,
          },
          at,
        ),
      );
      return saved;
    });
  }

  /** Re-extracts every stored page of a site (admin "Re-extract", backfill). */
  async extractSite(siteId: string, opts: { force?: boolean } = { force: true }): Promise<SiteFindings> {
    const { site, pages } = await this.sites.pageSources(siteId);
    for (const p of pages)
      await this.extractPage(
        {
          pageId: p.id,
          siteId,
          domain: site.domain,
          url: p.url,
          pageType: p.pageType,
          contentHash: p.contentHash,
          storageKey: p.storageKey,
        },
        opts,
      );
    return this.siteFindings(siteId);
  }

  /** Findings for a site, merged across its pages, with the pages they came from. */
  async siteFindings(siteId: string): Promise<SiteFindings> {
    const { site, pages } = await this.sites.pageSources(siteId);
    const byPage = new Map((await this.extractions.listBySite(siteId, "rules")).map((e) => [e.pageId, e]));
    return {
      siteId,
      domain: site.domain,
      pages: pages.map((p) => {
        const e = byPage.get(p.id);
        return {
          pageId: p.id,
          url: p.url,
          pageType: p.pageType,
          status: e?.status ?? "pending",
          reason: e?.reason ?? null,
          findingCount: e?.findingCount ?? 0,
          extractedAt: e?.extractedAt ?? null,
        };
      }),
      findings: mergeSiteFindings(
        pages.flatMap((p) => {
          const e = byPage.get(p.id);
          return e ? [{ pageId: p.id, url: p.url, pageType: p.pageType, findings: e.findings }] : [];
        }),
      ),
    };
  }
}
