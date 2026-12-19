import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { ProvidersConfigService } from "@core/config";
import { NotFoundError } from "@core/error";
import { PoliteFetchService } from "@core/fetch";
import type { PaginatedResult } from "@core/types";
import { StorageService } from "@core/storage";
import { decidePolicy, type RegionSetting } from "@domains/compliance";
import { SitesService, type PageRecord } from "@domains/crawling";
import {
  countryCode,
  detectJobBoard,
  freshWindow,
  jobPostingsFromHtml,
  JobSourceError,
  JobSourceRegistry,
  stateCode,
  type DetectedJobBoard,
  type RawPosting,
  type TitleRules,
} from "@domains/discovery";
import { EnrichmentService, type CreditEstimate } from "@domains/enrichment";
import { LeadsService } from "@domains/leads";
import { ProjectsService } from "@domains/projects";
import {
  companyPosting,
  jobPageLinks,
  linksIn,
  readStatus,
  type CompanyJobRead,
  type JobSourceLine,
  type PageLink,
} from "../domain/company-jobs.js";
import type { JobOrigin, JobPostingView } from "../domain/job-posting.js";
import { COMPANY_JOB_READ_REPOSITORY, COMPANY_JOBS_QUEUE, JOBS_CLOCK } from "../jobs.tokens.js";
import { CompanyJobReadRepository } from "../repositories/job-posting.repository.js";
import { JobPostingsService } from "./job-postings.service.js";

export const READ_COMPANY_JOBS = "read-company-jobs";
export type ReadCompanyJobsData = { siteId: string };

/** How many crawled sites one "read all" queues at most. */
const READ_ALL_LIMIT = 5000;
/** JobPostings taken from one page (a careers page can list many). */
const MAX_POSTINGS_PER_PAGE = 50;

/** Jobs read from one place, with whether the read saw everything (so missing jobs can be closed). */
interface SourceRead {
  line: JobSourceLine;
  origin: Exclude<JobOrigin, "directed">;
  adapter: string;
  raws: RawPosting[];
  complete: boolean;
}

interface ProjectRules {
  slug: string;
  timeZone: string;
  today: string;
  rules: TitleRules;
  regions: RegionSetting[];
  maxAgeDays: number;
}

export interface CompanyJobs {
  read: CompanyJobRead | null;
  postings: PaginatedResult<JobPostingView>;
}

export interface ApolloJobsResult {
  found: number;
  kept: number;
  credits: number;
  read: CompanyJobRead;
}

/**
 * Task 5.7a (Decision 0018): every crawled company's jobs, read from its careers page, the job pages that page
 * links to, and the job boards its careers links point at; and, when an admin asks and confirms the cost, from
 * Apollo. Only jobs whose title is relevant to the project are kept; all of them, fresh or not.
 */
@Injectable()
export class CompanyJobsService {
  private readonly logger = new Logger(CompanyJobsService.name);

  constructor(
    private readonly postings: JobPostingsService,
    @Inject(COMPANY_JOB_READ_REPOSITORY) private readonly reads: CompanyJobReadRepository,
    private readonly projects: ProjectsService,
    private readonly sites: SitesService,
    private readonly leads: LeadsService,
    private readonly registry: JobSourceRegistry,
    private readonly enrichment: EnrichmentService,
    private readonly fetcher: PoliteFetchService,
    private readonly storage: StorageService,
    private readonly providers: ProvidersConfigService,
    private readonly audit: AuditService,
    @InjectQueue(COMPANY_JOBS_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(JOBS_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  private get cfg() {
    return this.providers.config.crawler.company_jobs;
  }

  /** Queues a read of the site's jobs (one waiting read per site). Does nothing when switched off. */
  async enqueue(siteId: string): Promise<boolean> {
    if (!this.cfg.enabled) return false;
    await this.queue.add(READ_COMPANY_JOBS, { siteId } satisfies ReadCompanyJobsData, {
      jobId: `company-jobs-${siteId}`,
      attempts: 3,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: 500,
    });
    return true;
  }

  /** An admin asks to read one company's jobs again. */
  async enqueueDomain(
    projectSlug: string,
    domain: string,
  ): Promise<{ queued: boolean; reason: string | null }> {
    await this.projects.get(projectSlug);
    if (!this.cfg.enabled)
      return { queued: false, reason: "Reading company jobs is switched off (crawler.company_jobs.enabled)" };
    const site = await this.sites.findByDomain(domain);
    if (!site) return { queued: false, reason: `${domain} has not been crawled` };
    if (site.status !== "done")
      return { queued: false, reason: `${domain} has no finished crawl yet (${site.status})` };
    return { queued: await this.enqueue(site.id), reason: null };
  }

  /** Reads the jobs of every company the project has crawled (companies found before jobs were read). */
  async enqueueProject(projectSlug: string): Promise<{ queued: number }> {
    await this.projects.get(projectSlug);
    if (!this.cfg.enabled) return { queued: 0 };
    const ids = await this.sites.crawledIds(projectSlug, READ_ALL_LIMIT);
    for (const id of ids) await this.enqueue(id);
    return { queued: ids.length };
  }

  /** Worker: reads one site's jobs and stores them for each of its projects. */
  async readSite(siteId: string): Promise<CompanyJobRead[]> {
    let source: Awaited<ReturnType<SitesService["pageSources"]>>;
    try {
      source = await this.sites.pageSources(siteId);
    } catch (err) {
      if (err instanceof NotFoundError) return [];
      throw err;
    }
    const { site, pages } = source;
    if (site.status !== "done" || site.projects.length === 0) return [];
    const projects = await this.projectRules(site.projects);
    if (projects.length === 0) return [];

    const home = pages.find((p) => p.pageType === "home");
    const careers = pages.filter((p) => p.pageType === "careers");
    const careersHtml = new Map<string, string>();
    const links: PageLink[] = [];
    for (const page of [...(home ? [home] : []), ...careers]) {
      const html = await this.html(page);
      if (html === null) continue;
      if (page.pageType === "careers") careersHtml.set(page.url, html);
      links.push(...linksIn(html, page.url));
    }

    const sources: SourceRead[] = [await this.readOwnSite(site.domain, careers, careersHtml, links)];
    const boards = new Map<string, DetectedJobBoard>();
    for (const l of links) {
      const b = detectJobBoard(l.url);
      if (b && !boards.has(b.key)) boards.set(b.key, b);
    }
    for (const b of boards.values()) sources.push(await this.readBoard(b, projects[0]));

    const companyName = await this.companyName(site.domain);
    const out: CompanyJobRead[] = [];
    for (const p of projects) out.push(await this.store(p, site.domain, site.id, companyName, sources));
    return out;
  }

  /** The company's jobs as stored: the last read and its open postings, newest first. */
  async companyJobs(
    projectSlug: string,
    domain: string,
    page?: number,
    pageSize?: number,
  ): Promise<CompanyJobs> {
    const key = domain.toLowerCase();
    const [read, list] = await Promise.all([
      this.reads.find(projectSlug, key),
      this.postings.list(
        { projectSlug, freshness: "all", companyDomain: key, status: "open" },
        page,
        pageSize,
      ),
    ]);
    return { read, postings: list };
  }

  apolloEstimate(domain: string): Promise<CreditEstimate> {
    return this.enrichment.companyJobsEstimate(domain);
  }

  /**
   * Finds the company's jobs in Apollo after an admin confirmed the cost (Decision 0018). Audited with the credits
   * spent. Apollo's list is complete, so jobs it no longer lists are closed.
   */
  async findInApollo(
    projectSlug: string,
    domain: string,
    confirmedCredits: number,
    actor: string,
  ): Promise<ApolloJobsResult> {
    const [p] = await this.projectRules([projectSlug]);
    if (!p) throw new NotFoundError("Project", projectSlug);
    const key = domain.toLowerCase();
    const result = await this.enrichment.companyJobs(key, confirmedCredits);
    const raws: RawPosting[] = result.jobs
      .filter((j) => j.url !== null && /^https?:\/\//i.test(j.url))
      .map((j) => {
        const country = countryCode(j.country);
        return {
          externalId: j.id,
          url: j.url!,
          title: j.title,
          companyName: result.organization?.name ?? null,
          city: j.city,
          state: country === "US" || country === null ? stateCode(j.state) : j.state,
          country,
          posted: j.postedAt,
          updated: null,
          employmentType: null,
          text: "",
        };
      });
    const apollo: SourceRead = {
      line: {
        name: "Apollo",
        kind: "apollo",
        status: result.organization ? "read" : "nothing",
        found: raws.length,
        kept: 0,
        note: result.organization ? null : `Apollo doesn't know ${key}`,
      },
      origin: "apollo",
      adapter: "apollo",
      raws,
      complete: result.organization !== null,
    };
    const previous = await this.reads.find(projectSlug, key);
    const kept = await this.storeSource(
      p,
      key,
      (await this.companyName(key)) ?? result.organization?.name ?? null,
      apollo,
    );
    const sources = [
      ...(previous?.sources ?? []).filter((s) => s.kind !== "apollo"),
      { ...apollo.line, kept: kept.kept },
    ];
    const read: CompanyJobRead = {
      projectSlug,
      domain: key,
      siteId: previous?.siteId ?? null,
      status: readStatus(
        sources,
        sources.reduce((n, s) => n + s.kept, 0),
      ),
      sources,
      found: sources.reduce((n, s) => n + s.found, 0),
      kept: sources.reduce((n, s) => n + s.kept, 0),
      closed: (previous?.closed ?? 0) + kept.closed,
      note: previous?.note ?? null,
      readAt: this.now(),
    };
    await this.reads.save(read);
    await this.audit.record({
      actor,
      action: "jobs.apollo_company_jobs",
      entityType: "Company",
      entityId: key,
      after: {
        projectSlug,
        credits: result.credits,
        found: raws.length,
        kept: kept.kept,
        closed: kept.closed,
      },
    });
    return { found: raws.length, kept: kept.kept, credits: result.credits, read };
  }

  // ── reading ───────────────────────────────────────────────────────────────

  /** JobPostings on the careers pages, and on the job pages they link to (one polite request each). */
  private async readOwnSite(
    domain: string,
    careers: PageRecord[],
    careersHtml: Map<string, string>,
    links: PageLink[],
  ): Promise<SourceRead> {
    const raws: RawPosting[] = [];
    for (const [url, html] of careersHtml)
      raws.push(...jobPostingsFromHtml(html, url, MAX_POSTINGS_PER_PAGE));
    const careersLinks = careers.length
      ? links.filter((l) => careers.some((c) => c.url === l.url) === false)
      : links;
    const targets = jobPageLinks(
      careersLinks,
      domain,
      careers.map((c) => c.url),
      this.cfg.max_job_pages + 1,
    );
    const more = targets.length > this.cfg.max_job_pages;
    let failed = 0;
    for (const url of targets.slice(0, this.cfg.max_job_pages)) {
      const r = await this.fetcher.get(url);
      if (r.kind !== "ok" || (r.contentType && !/html/i.test(r.contentType))) {
        failed++;
        continue;
      }
      raws.push(...jobPostingsFromHtml(r.body, r.finalUrl, 5));
    }
    const opened = Math.min(targets.length, this.cfg.max_job_pages);
    const nothing = careers.length === 0 && opened === 0 && raws.length === 0;
    const notes: string[] = [];
    if (careers.length === 0) notes.push("no careers page linked from the home page");
    if (opened) notes.push(`${opened} job page${opened === 1 ? "" : "s"} opened`);
    if (failed) notes.push(`${failed} could not be read`);
    if (more) notes.push(`more job pages than max_job_pages (${this.cfg.max_job_pages})`);
    return {
      line: {
        name: "Company site",
        kind: "company_site",
        status: nothing ? "nothing" : failed || more ? "partial" : "read",
        found: raws.length,
        kept: 0,
        note: notes.length ? notes.join("; ") : null,
      },
      origin: "company_site",
      adapter: "company_site",
      raws,
      // Closing needs proof a job is gone: every job page was read and none was left out.
      complete: !nothing && failed === 0 && !more,
    };
  }

  private async readBoard(b: DetectedJobBoard, p: ProjectRules): Promise<SourceRead> {
    if (!b.supported)
      return {
        line: {
          name: b.name,
          kind: "job_board",
          status: "unsupported",
          found: 0,
          kept: 0,
          note: `${b.name} can't be read yet`,
        },
        origin: "job_board",
        adapter: b.key,
        raws: [],
        complete: false,
      };
    const raws: RawPosting[] = [];
    let more = false;
    try {
      const adapter = this.registry.build({ name: b.label, companyName: null }, b.adapter);
      for await (const item of adapter.postings({
        keywords: [...p.rules.keywords],
        window: freshWindow(this.now(), p.timeZone, p.maxAgeDays),
        timeZone: p.timeZone,
        maxRequests: this.cfg.max_board_requests,
        isKnown: () => Promise.resolve(false),
      })) {
        if (item.kind === "posting") raws.push(item.posting);
        if (item.kind === "more_left") more = true;
      }
    } catch (err) {
      if (!(err instanceof JobSourceError)) throw err;
      return {
        line: {
          name: b.label,
          kind: "job_board",
          status: "failed",
          found: raws.length,
          kept: 0,
          note: err.message,
        },
        origin: "job_board",
        adapter: b.key,
        raws,
        complete: false,
      };
    }
    return {
      line: {
        name: b.label,
        kind: "job_board",
        status: more ? "partial" : "read",
        found: raws.length,
        kept: 0,
        note: more ? `more jobs than max_board_requests (${this.cfg.max_board_requests}) allows` : null,
      },
      origin: "job_board",
      adapter: b.key,
      raws,
      complete: !more,
    };
  }

  // ── storing ───────────────────────────────────────────────────────────────

  private async store(
    p: ProjectRules,
    domain: string,
    siteId: string,
    companyName: string | null,
    sources: SourceRead[],
  ): Promise<CompanyJobRead> {
    const previous = await this.reads.find(p.slug, domain);
    const lines: JobSourceLine[] = [];
    let kept = 0;
    let closed = 0;
    for (const s of sources) {
      const r = await this.storeSource(p, domain, companyName, s);
      kept += r.kept;
      closed += r.closed;
      lines.push({ ...s.line, kept: r.kept });
    }
    // An earlier Apollo read stays on the record: it is a separate, paid source.
    const apollo = previous?.sources.find((s) => s.kind === "apollo");
    const all = apollo ? [...lines, apollo] : lines;
    const read: CompanyJobRead = {
      projectSlug: p.slug,
      domain,
      siteId,
      status: readStatus(all, kept + (apollo?.kept ?? 0)),
      sources: all,
      found: all.reduce((n, s) => n + s.found, 0),
      kept: kept + (apollo?.kept ?? 0),
      closed,
      note: null,
      readAt: this.now(),
    };
    await this.reads.save(read);
    return read;
  }

  private async storeSource(
    p: ProjectRules,
    domain: string,
    companyName: string | null,
    s: SourceRead,
  ): Promise<{ kept: number; closed: number }> {
    const seen: string[] = [];
    for (const raw of s.raws) {
      const draft = companyPosting(raw, {
        projectSlug: p.slug,
        companyDomain: domain,
        companyName,
        origin: s.origin,
        adapter: s.adapter,
        sourceName: s.line.name,
        timeZone: p.timeZone,
        today: p.today,
        rules: p.rules,
        personalData: (country, hasNanpPhone) =>
          decidePolicy({ country, domain, hasNanpPhone }, [p.regions]).personalData,
      });
      if (draft) seen.push(await this.postings.save(draft));
    }
    const closed = s.complete
      ? await this.postings.closeMissing({
          projectSlug: p.slug,
          companyDomain: domain,
          origin: s.origin,
          adapter: s.adapter,
          seen,
        })
      : 0;
    return { kept: new Set(seen).size, closed };
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private async projectRules(slugs: string[]): Promise<ProjectRules[]> {
    const out: ProjectRules[] = [];
    for (const slug of slugs) {
      try {
        const project = await this.projects.get(slug);
        const d = (await this.projects.getConfig(slug)).directed_searches;
        out.push({
          slug,
          timeZone: d.timezone,
          today: freshWindow(this.now(), d.timezone, 1).to,
          rules: { keywords: d.title_keywords, excludes: d.title_excludes },
          regions: project.regions,
          maxAgeDays: d.max_age_days,
        });
      } catch (err) {
        if (!(err instanceof NotFoundError)) throw err;
        this.logger.warn(`Project ${slug} no longer exists; its company jobs are not read`);
      }
    }
    return out;
  }

  private async companyName(domain: string): Promise<string | null> {
    const id = (await this.leads.companyIdsByDomain([domain])).get(domain);
    if (!id) return null;
    return (await this.leads.getCompany(id)).name;
  }

  /** The stored HTML, or the page fetched again (politely) when storage is off or the copy is gone. */
  private async html(page: PageRecord): Promise<string | null> {
    if (page.storageKey && this.storage.enabled) {
      const stored = await this.storage.getText(page.storageKey).catch(() => null);
      if (stored !== null) return stored;
    }
    const r = await this.fetcher.get(page.url);
    return r.kind === "ok" ? r.body : null;
  }
}
