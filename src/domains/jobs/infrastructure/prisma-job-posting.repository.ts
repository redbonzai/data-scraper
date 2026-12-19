import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { JobOrigin, JobPosting, JobPostingFilter, JobWindow } from "../domain/job-posting.js";
import { JobPostingRepository, type JobPostingDraft } from "../repositories/job-posting.repository.js";

const toDate = (day: string | null) => (day === null ? null : new Date(`${day}T00:00:00Z`));
const toDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

function toJobPosting(r: Prisma.JobPostingGetPayload<object>): JobPosting {
  const { canonicalUrl: _canonicalUrl, ...rest } = r;
  return { ...rest, postedOn: toDay(r.postedOn), sourceUpdatedOn: toDay(r.sourceUpdatedOn) };
}

/** Dated within the window, or undated and first seen within it (see JobWindow). */
export function freshWhere(window: JobWindow): Prisma.JobPostingWhereInput {
  return {
    OR: [
      { postedOn: { gte: toDate(window.from)!, lte: toDate(window.to)! } },
      {
        OR: [{ postedOn: null }, { postedOn: { gt: toDate(window.to)! } }],
        firstSeenAt: { gte: window.firstSeenSince },
      },
    ],
  };
}

@Injectable()
export class PrismaJobPostingRepository extends JobPostingRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async save(d: JobPostingDraft, at: Date): Promise<string> {
    const data = {
      ...d,
      postedOn: toDate(d.postedOn),
      sourceUpdatedOn: toDate(d.sourceUpdatedOn),
      lastSeenAt: at,
      closedAt: null,
    };
    return this.prisma.$transaction(async (tx) => {
      // One writer at a time per project, so two sources finding the same URL can't collide on the unique keys.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`job-postings:${d.projectSlug}`}))`;
      const bySource = d.sourceId === null ? [] : [{ sourceId: d.sourceId, externalId: d.externalId }];
      const matches = await tx.jobPosting.findMany({
        where: { OR: [...bySource, { projectSlug: d.projectSlug, canonicalUrl: d.canonicalUrl }] },
        select: { id: true, sourceId: true, externalId: true, origin: true },
      });
      const same =
        matches.find(
          (m) => d.sourceId !== null && m.sourceId === d.sourceId && m.externalId === d.externalId,
        ) ?? matches[0];
      if (!same) return (await tx.jobPosting.create({ data: { ...data, firstSeenAt: at } })).id;
      const others = matches.filter((m) => m.id !== same.id).map((m) => m.id);
      if (others.length) await tx.jobPosting.deleteMany({ where: { id: { in: others } } });
      // A directed search's posting stays the directed search's; another read only confirms it is still listed.
      const keepSource = same.origin === "directed" && d.origin !== "directed";
      await tx.jobPosting.update({
        where: { id: same.id },
        data: keepSource ? { lastSeenAt: at, closedAt: null } : data,
      });
      return same.id;
    });
  }

  async closeMissing(
    q: { projectSlug: string; companyDomain: string; origin: JobOrigin; adapter: string; seen: string[] },
    at: Date,
  ): Promise<number> {
    const r = await this.prisma.jobPosting.updateMany({
      where: {
        projectSlug: q.projectSlug,
        companyDomain: q.companyDomain,
        origin: q.origin,
        adapter: q.adapter,
        closedAt: null,
        id: { notIn: q.seen },
      },
      data: { closedAt: at },
    });
    return r.count;
  }

  async findById(id: string): Promise<JobPosting | null> {
    const r = await this.prisma.jobPosting.findUnique({ where: { id } });
    return r ? toJobPosting(r) : null;
  }

  async list(
    f: JobPostingFilter,
    window: JobWindow,
    skip: number,
    take: number,
  ): Promise<{ rows: JobPosting[]; total: number }> {
    const from = toDate(window.from)!;
    const to = toDate(window.to)!;
    const has = (s: string) => ({ contains: s, mode: "insensitive" as const });
    const and: Prisma.JobPostingWhereInput[] = [];
    if (f.freshness === "fresh") and.push(freshWhere(window));
    if (f.freshness === "stale") and.push({ postedOn: { lt: from } });
    if (f.freshness === "undated")
      and.push({
        OR: [{ postedOn: null }, { postedOn: { gt: to } }],
        firstSeenAt: { lt: window.firstSeenSince },
      });
    if (f.sourceId) and.push({ sourceId: f.sourceId });
    if (f.company) and.push({ OR: [{ companyName: has(f.company) }, { companyDomain: has(f.company) }] });
    if (f.location)
      and.push({ OR: [{ city: has(f.location) }, { state: { equals: f.location, mode: "insensitive" } }] });
    if (f.q) and.push({ OR: [{ title: has(f.q) }, { excerpt: has(f.q) }] });
    const contact: Prisma.JobPostingWhereInput = {
      OR: [{ contactEmail: { not: null } }, { contactPhone: { not: null } }],
    };
    if (f.hasContact !== undefined) and.push(f.hasContact ? contact : { NOT: contact });
    if (f.hiringContact === "found") and.push({ hiringContact: { status: "found" } });
    if (f.hiringContact === "none") and.push({ hiringContact: { status: "none" } });
    if (f.hiringContact === "pending") and.push({ hiringContact: null });
    if (f.origin) and.push({ origin: f.origin });
    if (f.companyDomain) and.push({ companyDomain: f.companyDomain.toLowerCase() });
    const status = f.status ?? "open";
    if (status === "open") and.push({ closedAt: null });
    if (status === "closed") and.push({ closedAt: { not: null } });
    const where = { projectSlug: f.projectSlug, AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.jobPosting.findMany({
        where,
        orderBy: [{ postedOn: { sort: "desc", nulls: "last" } }, { firstSeenAt: "desc" }, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.jobPosting.count({ where }),
    ]);
    return { rows: rows.map(toJobPosting), total };
  }

  async clearContact(kind: "email" | "phone" | "domain", value: string): Promise<number> {
    const hasContact: Prisma.JobPostingWhereInput = {
      OR: [{ contactEmail: { not: null } }, { contactPhone: { not: null } }],
    };
    const matches: Record<typeof kind, Prisma.JobPostingWhereInput> = {
      email: { contactEmail: value },
      phone: { contactPhone: value },
      domain: {
        OR: [
          { companyDomain: value },
          { contactEmail: { endsWith: `@${value}` } },
          { contactEmail: { endsWith: `.${value}` } },
        ],
      },
    };
    const [cleared] = await this.prisma.$transaction([
      this.prisma.jobPosting.updateMany({
        where: { AND: [hasContact, matches[kind]] },
        data: {
          ...(kind !== "phone" ? { contactEmail: null } : {}),
          ...(kind !== "email" ? { contactPhone: null } : {}),
        },
      }),
      // A name is only kept while there is a way to reach the person.
      this.prisma.jobPosting.updateMany({
        where: { contactEmail: null, contactPhone: null, contactName: { not: null } },
        data: { contactName: null },
      }),
    ]);
    return cleared.count;
  }
}
