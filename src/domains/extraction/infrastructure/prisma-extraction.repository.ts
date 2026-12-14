import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { ExtractionMethod, NewPageExtraction, PageExtraction } from "../domain/extraction.js";
import type { Finding } from "../domain/finding.js";
import { ExtractionRepository } from "../repositories/extraction.repository.js";

function toExtraction(r: Prisma.PageExtractionGetPayload<object>): PageExtraction {
  return {
    id: r.id,
    pageId: r.pageId,
    siteId: r.siteId,
    method: r.method as ExtractionMethod,
    extractorVersion: r.extractorVersion,
    contentHash: r.contentHash,
    status: r.status,
    reason: r.reason,
    findings: r.findings as unknown as Finding[],
    findingCount: r.findingCount,
    extractedAt: r.extractedAt,
  };
}

@Injectable()
export class PrismaExtractionRepository extends ExtractionRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async find(pageId: string, method: ExtractionMethod): Promise<PageExtraction | null> {
    const r = await this.prisma.pageExtraction.findUnique({ where: { pageId_method: { pageId, method } } });
    return r ? toExtraction(r) : null;
  }

  async save(e: NewPageExtraction, tx: Tx): Promise<PageExtraction> {
    const data = {
      siteId: e.siteId,
      extractorVersion: e.extractorVersion,
      contentHash: e.contentHash,
      status: e.status,
      reason: e.reason,
      findings: e.findings as unknown as Prisma.InputJsonValue,
      findingCount: e.findings.length,
      extractedAt: e.extractedAt,
    };
    const r = await tx.pageExtraction.upsert({
      where: { pageId_method: { pageId: e.pageId, method: e.method } },
      create: { pageId: e.pageId, method: e.method, ...data },
      update: data,
    });
    return toExtraction(r);
  }

  async listBySite(siteId: string, method?: ExtractionMethod): Promise<PageExtraction[]> {
    const rows = await this.prisma.pageExtraction.findMany({
      where: { siteId, ...(method ? { method } : {}) },
      orderBy: { extractedAt: "asc" },
    });
    return rows.map(toExtraction);
  }
}
