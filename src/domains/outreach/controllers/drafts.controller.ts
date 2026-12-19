import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { CurrentAdmin, SuperAdmin, type CurrentAdminUser } from "@core/auth";
import type { PaginatedResult } from "@core/types";
import type { Call, DraftView } from "../domain/views.js";
import {
  EditDraftBody,
  ListCallsQuery,
  ListDraftsQuery,
  RecordCallBody,
  ReviewDraftsBody,
} from "../dto/outreach.dto.js";
import { CallsService } from "../services/calls.service.js";
import { DraftsService } from "../services/drafts.service.js";
import { SendingService } from "../services/sending.service.js";

@Controller({ path: "outreach", version: "1" })
export class DraftsController {
  constructor(
    private readonly drafts: DraftsService,
    private readonly calls: CallsService,
    private readonly sending: SendingService,
  ) {}

  /** Super admin: the recipient of this sent email complained. Suppresses them and pauses the campaign. */
  @Post("drafts/:id/complaint")
  @SuperAdmin()
  @HttpCode(204)
  complaint(@Param("id", ParseUUIDPipe) id: string, @CurrentAdmin() admin: CurrentAdminUser): Promise<void> {
    return this.sending.recordComplaint(id, admin.email);
  }

  @Get("drafts")
  list(@Query() q: ListDraftsQuery): Promise<PaginatedResult<DraftView>> {
    const { page, pageSize, ...f } = q;
    return this.drafts.list(
      Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)),
      page,
      pageSize,
    );
  }

  @Get("drafts/:id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<DraftView> {
    return this.drafts.get(id);
  }

  @Patch("drafts/:id")
  edit(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: EditDraftBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<DraftView> {
    return this.drafts.edit(
      id,
      {
        ...(body.subject === undefined ? {} : { subject: body.subject }),
        ...(body.body === undefined ? {} : { body: body.body }),
      },
      admin.email,
    );
  }

  /** Approve or reject pending drafts, one or many. Approved drafts wait for sending (Task 5.5). */
  @Post("drafts/review")
  @HttpCode(200)
  review(@Body() body: ReviewDraftsBody, @CurrentAdmin() admin: CurrentAdminUser) {
    return this.drafts.review(body.ids, body.decision, admin.email, body.reason);
  }

  @Get("calls")
  listCalls(@Query() q: ListCallsQuery): Promise<PaginatedResult<Call>> {
    const { page, pageSize, ...f } = q;
    return this.calls.list(
      Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)),
      page,
      pageSize,
    );
  }

  @Patch("calls/:id")
  recordCall(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: RecordCallBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<Call> {
    return this.calls.record(id, { outcome: body.outcome ?? null, notes: body.notes }, admin.email);
  }
}
