import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { CompanyJobRead, CompanyJobReadStatus, JobSourceLine } from "../domain/company-jobs.js";
import { CompanyJobReadRepository } from "../repositories/job-posting.repository.js";

@Injectable()
export class PrismaCompanyJobReadRepository extends CompanyJobReadRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async save(r: CompanyJobRead): Promise<void> {
    const data = {
      siteId: r.siteId,
      status: r.status,
      sources: r.sources as unknown as object,
      found: r.found,
      kept: r.kept,
      closed: r.closed,
      note: r.note?.slice(0, 1000) ?? null,
      readAt: r.readAt,
    };
    await this.prisma.companyJobRead.upsert({
      where: { projectSlug_domain: { projectSlug: r.projectSlug, domain: r.domain } },
      create: { projectSlug: r.projectSlug, domain: r.domain, ...data },
      update: data,
    });
  }

  async find(projectSlug: string, domain: string): Promise<CompanyJobRead | null> {
    const r = await this.prisma.companyJobRead.findUnique({
      where: { projectSlug_domain: { projectSlug, domain } },
    });
    return r
      ? {
          ...r,
          status: r.status as CompanyJobReadStatus,
          sources: r.sources as unknown as JobSourceLine[],
        }
      : null;
  }
}
