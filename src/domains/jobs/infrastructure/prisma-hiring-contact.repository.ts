import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { HiringContact } from "../domain/hiring-contact.js";
import type { JobWindow } from "../domain/job-posting.js";
import { freshWhere } from "./prisma-job-posting.repository.js";
import { HiringContactRepository } from "../repositories/hiring-contact.repository.js";

const toContact = (r: Prisma.HiringContactGetPayload<object>): HiringContact => ({
  ...r,
  steps: (r.steps as unknown as string[]) ?? [],
});

@Injectable()
export class PrismaHiringContactRepository extends HiringContactRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async find(postingId: string): Promise<HiringContact | null> {
    const r = await this.prisma.hiringContact.findUnique({ where: { postingId } });
    return r ? toContact(r) : null;
  }

  async findMany(postingIds: string[]): Promise<Map<string, HiringContact>> {
    if (!postingIds.length) return new Map();
    const rows = await this.prisma.hiringContact.findMany({ where: { postingId: { in: postingIds } } });
    return new Map(rows.map((r) => [r.postingId, toContact(r)]));
  }

  async save(c: HiringContact): Promise<HiringContact> {
    const data = { ...c, steps: c.steps as unknown as Prisma.InputJsonValue };
    const { postingId, ...rest } = data;
    return toContact(
      await this.prisma.hiringContact.upsert({ where: { postingId }, create: data, update: rest }),
    );
  }

  async freshNeedingContact(
    projectSlug: string,
    window: JobWindow,
    resolvedBefore: Date,
    limit: number,
  ): Promise<string[]> {
    const rows = await this.prisma.jobPosting.findMany({
      where: {
        projectSlug,
        closedAt: null,
        AND: [
          freshWhere(window),
          { OR: [{ hiringContact: null }, { hiringContact: { resolvedAt: { lt: resolvedBefore } } }] },
        ],
      },
      select: { id: true },
      orderBy: [{ postedOn: { sort: "desc", nulls: "last" } }, { firstSeenAt: "desc" }, { id: "asc" }],
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  async suppress(kind: "email" | "phone" | "domain", value: string): Promise<number> {
    const where: Prisma.HiringContactWhereInput =
      kind === "email"
        ? { email: value }
        : kind === "phone"
          ? { phone: value }
          : {
              OR: [
                { email: { endsWith: `@${value}` } },
                { email: { endsWith: `.${value}` } },
                { posting: { companyDomain: value } },
              ],
            };
    const r = await this.prisma.hiringContact.updateMany({
      where: { AND: [where, { status: "found" }] },
      data: {
        status: "none",
        source: null,
        name: null,
        title: null,
        email: null,
        emailStatus: null,
        phone: null,
        contactId: null,
        reason: `Suppressed (${kind} on the do-not-contact list)`,
      },
    });
    return r.count;
  }
}
