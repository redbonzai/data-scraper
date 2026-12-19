import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { RobotsDecision } from "@core/fetch";
import type { PageRecord, Site } from "../domain/site.js";
import { SiteRepository, type NewPage, type SiteFilter } from "../repositories/site.repository.js";

const siteInclude = {
  sources: { select: { projectSlug: true }, distinct: ["projectSlug"] },
} as const satisfies Prisma.SiteInclude;
type SiteRow = Prisma.SiteGetPayload<{ include: typeof siteInclude }>;

function toSite(r: SiteRow): Site {
  return {
    id: r.id,
    domain: r.domain,
    status: r.status,
    robotsDecision: r.robotsDecision,
    crawlDelaySeconds: r.crawlDelaySeconds,
    pagesFetched: r.pagesFetched,
    lastCrawledAt: r.lastCrawledAt,
    blockedReason: r.blockedReason,
    lastError: r.lastError,
    companyId: r.companyId,
    projects: [...new Set(r.sources.map((s) => s.projectSlug))].sort(),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function toPage(r: Prisma.PageGetPayload<object>): PageRecord {
  return {
    id: r.id,
    siteId: r.siteId,
    url: r.url,
    pageType: r.pageType,
    httpStatus: r.httpStatus,
    contentHash: r.contentHash,
    bytes: r.bytes,
    title: r.title,
    rendered: r.rendered,
    storageKey: r.storageKey,
    fetchedAt: r.fetchedAt,
  };
}

@Injectable()
export class PrismaSiteRepository extends SiteRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async upsertFromHit(
    input: { domain: string; projectSlug: string; hitId: string; url: string },
    tx: Tx = this.prisma,
  ): Promise<Site> {
    const site = await tx.site.upsert({
      where: { domain: input.domain },
      create: { domain: input.domain },
      update: {},
    });
    await tx.siteSource.createMany({
      data: [{ siteId: site.id, projectSlug: input.projectSlug, hitId: input.hitId, url: input.url }],
      skipDuplicates: true,
    });
    return toSite(await tx.site.findUniqueOrThrow({ where: { id: site.id }, include: siteInclude }));
  }

  async findById(id: string): Promise<Site | null> {
    const r = await this.prisma.site.findUnique({ where: { id }, include: siteInclude });
    return r ? toSite(r) : null;
  }

  async findByDomain(domain: string): Promise<Site | null> {
    const r = await this.prisma.site.findUnique({
      where: { domain: domain.toLowerCase() },
      include: siteInclude,
    });
    return r ? toSite(r) : null;
  }

  async crawledIds(projectSlug: string, limit: number): Promise<string[]> {
    const rows = await this.prisma.site.findMany({
      where: { status: "done", sources: { some: { projectSlug } } },
      orderBy: [{ lastCrawledAt: "asc" }, { id: "asc" }],
      select: { id: true },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  async list(filter: SiteFilter, skip: number, take: number): Promise<{ rows: Site[]; total: number }> {
    const where: Prisma.SiteWhereInput = {
      ...(filter.q ? { domain: { contains: filter.q.trim().toLowerCase() } } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.robotsDecision ? { robotsDecision: filter.robotsDecision } : {}),
      ...(filter.projectSlug ? { sources: { some: { projectSlug: filter.projectSlug } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.site.findMany({
        where,
        include: siteInclude,
        orderBy: [{ updatedAt: "desc" }],
        skip,
        take,
      }),
      this.prisma.site.count({ where }),
    ]);
    return { rows: rows.map(toSite), total };
  }

  async listPages(
    siteId: string,
    skip: number,
    take: number,
  ): Promise<{ rows: PageRecord[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.page.findMany({ where: { siteId }, orderBy: [{ fetchedAt: "asc" }], skip, take }),
      this.prisma.page.count({ where: { siteId } }),
    ]);
    return { rows: rows.map(toPage), total };
  }

  async findPage(id: string): Promise<PageRecord | null> {
    const r = await this.prisma.page.findUnique({ where: { id } });
    return r ? toPage(r) : null;
  }

  async allPages(siteId: string): Promise<PageRecord[]> {
    const rows = await this.prisma.page.findMany({ where: { siteId }, orderBy: [{ fetchedAt: "asc" }] });
    return rows.map(toPage);
  }

  async linkCompany(siteId: string, companyId: string, tx?: Tx): Promise<void> {
    await (tx ?? this.prisma).site.update({ where: { id: siteId }, data: { companyId } });
  }

  async listIdsToResume(): Promise<string[]> {
    const rows = await this.prisma.site.findMany({
      where: { status: { in: ["pending", "crawling"] } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => r.id);
  }

  async markCrawling(id: string): Promise<void> {
    await this.prisma.site.update({ where: { id }, data: { status: "crawling" } });
  }

  async setRobots(id: string, decision: RobotsDecision, crawlDelaySeconds: number | null): Promise<void> {
    await this.prisma.site.update({ where: { id }, data: { robotsDecision: decision, crawlDelaySeconds } });
  }

  async markBlocked(id: string, reason: string, at: Date, tx: Tx = this.prisma): Promise<void> {
    await tx.site.update({
      where: { id },
      data: { status: "blocked", blockedReason: reason, lastCrawledAt: at, lastError: null },
    });
  }

  async markError(id: string, error: string, at: Date): Promise<void> {
    await this.prisma.site.update({
      where: { id },
      data: { status: "error", lastError: error.slice(0, 1000), lastCrawledAt: at },
    });
  }

  async markDone(id: string, at: Date, note: string | null, tx?: Tx): Promise<number> {
    const db = tx ?? this.prisma;
    const pagesFetched = await db.page.count({ where: { siteId: id } });
    await db.site.update({
      where: { id },
      data: {
        status: "done",
        pagesFetched,
        lastCrawledAt: at,
        blockedReason: null,
        lastError: note?.slice(0, 1000) ?? null,
      },
    });
    return pagesFetched;
  }

  async savePage(siteId: string, page: NewPage, tx: Tx): Promise<PageRecord> {
    const r = await tx.page.upsert({
      where: { siteId_url: { siteId, url: page.url } },
      create: { siteId, ...page },
      update: page,
    });
    return toPage(r);
  }
}
