import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import { CurrentAdmin, type CurrentAdminUser } from "@core/auth";
import type { CreditEstimate } from "@domains/enrichment";
import {
  CompanyDomainQuery,
  CompanyJobsQuery,
  FindApolloJobsBody,
  ReadCompanyJobsBody,
  ReadProjectJobsBody,
} from "../dto/jobs.dto.js";
import {
  CompanyJobsService,
  type ApolloJobsResult,
  type CompanyJobs,
} from "../services/company-jobs.service.js";

/** A company's jobs (Task 5.7a): what was read, its open postings, reading again, and Apollo with a confirmed cost. */
@Controller({ path: "company-jobs", version: "1" })
export class CompanyJobsController {
  constructor(private readonly companyJobs: CompanyJobsService) {}

  @Get()
  get(@Query() q: CompanyJobsQuery): Promise<CompanyJobs> {
    return this.companyJobs.companyJobs(q.projectSlug, q.domain, q.page, q.pageSize);
  }

  /** Reads the company's jobs again from its site and job boards (free; polite crawling). */
  @Post("read")
  @HttpCode(202)
  read(@Body() body: ReadCompanyJobsBody): Promise<{ queued: boolean; reason: string | null }> {
    return this.companyJobs.enqueueDomain(body.projectSlug, body.domain);
  }

  /** Reads the jobs of every company the project has crawled. */
  @Post("read-all")
  @HttpCode(202)
  readAll(@Body() body: ReadProjectJobsBody): Promise<{ queued: number }> {
    return this.companyJobs.enqueueProject(body.projectSlug);
  }

  /** What finding the company's jobs in Apollo costs now, and the month's balance. Spends nothing. */
  @Get("apollo-estimate")
  apolloEstimate(@Query() q: CompanyDomainQuery): Promise<CreditEstimate> {
    return this.companyJobs.apolloEstimate(q.domain);
  }

  /** Finds the company's jobs in Apollo. `confirmCredits` must equal the current estimate (409 when it changed). */
  @Post("apollo")
  @HttpCode(200)
  apollo(
    @Body() body: FindApolloJobsBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<ApolloJobsResult> {
    return this.companyJobs.findInApollo(body.projectSlug, body.domain, body.confirmCredits, admin.email);
  }
}
