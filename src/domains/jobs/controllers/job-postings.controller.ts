import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import type { PaginatedResult } from "@core/types";
import type { JobPostingView } from "../domain/job-posting.js";
import { FindHiringContactsBody, ListJobPostingsQuery } from "../dto/jobs.dto.js";
import { HiringContactsService } from "../services/hiring-contacts.service.js";
import { JobPostingsService } from "../services/job-postings.service.js";

@Controller({ path: "job-postings", version: "1" })
export class JobPostingsController {
  constructor(
    private readonly postings: JobPostingsService,
    private readonly hiringContacts: HiringContactsService,
  ) {}

  @Get()
  list(@Query() q: ListJobPostingsQuery): Promise<PaginatedResult<JobPostingView>> {
    const { page, pageSize, projectSlug, freshness, hasContact, hiringContact, ...text } = q;
    const given = Object.fromEntries(Object.entries(text).filter(([, v]) => v !== undefined && v !== ""));
    return this.postings.list(
      {
        projectSlug,
        freshness: freshness ?? "fresh",
        ...given,
        ...(hasContact === undefined ? {} : { hasContact }),
        ...(hiringContact === undefined ? {} : { hiringContact }),
      },
      page,
      pageSize,
    );
  }

  /** Queues the hiring-contact search for every fresh posting in the project that has none yet. */
  @Post("hiring-contacts")
  @HttpCode(202)
  findAll(@Body() body: FindHiringContactsBody): Promise<{ queued: number }> {
    return this.hiringContacts.enqueueFresh(body.projectSlug);
  }

  /** Finds (again) the hiring contact for one posting, now. May spend Apollo credits. */
  @Post(":id/hiring-contact")
  @HttpCode(200)
  async findOne(@Param("id", ParseUUIDPipe) id: string): Promise<JobPostingView> {
    await this.hiringContacts.resolve(id, { force: true });
    return this.postings.get(id);
  }

  @Get(":id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<JobPostingView> {
    return this.postings.get(id);
  }
}
