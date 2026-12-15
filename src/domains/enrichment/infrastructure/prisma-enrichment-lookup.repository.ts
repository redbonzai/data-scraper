import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import {
  EnrichmentLookupRepository,
  type EnrichmentLookupRecord,
} from "../repositories/enrichment-lookup.repository.js";

@Injectable()
export class PrismaEnrichmentLookupRepository extends EnrichmentLookupRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findSince(
    provider: string,
    kind: string,
    key: string,
    since: Date,
  ): Promise<{ result: unknown; createdAt: Date } | null> {
    return this.prisma.enrichmentLookup.findFirst({
      where: { provider, kind, key, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      select: { result: true, createdAt: true },
    });
  }

  async record(l: EnrichmentLookupRecord, at: Date): Promise<void> {
    await this.prisma.enrichmentLookup.create({
      data: {
        ...l,
        result: JSON.parse(JSON.stringify(l.result ?? null)) as Prisma.InputJsonValue,
        createdAt: at,
      },
    });
  }

  async creditsSince(provider: string, since: Date): Promise<number> {
    const r = await this.prisma.enrichmentLookup.aggregate({
      where: { provider, createdAt: { gte: since } },
      _sum: { credits: true },
    });
    return r._sum.credits ?? 0;
  }

  async creditsByRunSince(provider: string, since: Date): Promise<{ runId: string; credits: number }[]> {
    const rows = await this.prisma.enrichmentLookup.groupBy({
      by: ["runId"],
      where: { provider, createdAt: { gte: since }, runId: { not: null }, credits: { gt: 0 } },
      _sum: { credits: true },
    });
    return rows
      .map((r) => ({ runId: r.runId!, credits: r._sum.credits ?? 0 }))
      .sort((a, b) => b.credits - a.credits || a.runId.localeCompare(b.runId));
  }
}
