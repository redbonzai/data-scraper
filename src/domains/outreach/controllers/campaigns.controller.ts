import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { CurrentAdmin, SuperAdmin, type CurrentAdminUser } from "@core/auth";
import type { AbResult } from "../domain/ab-test.js";
import type { CampaignView } from "../domain/views.js";
import {
  CreateCampaignBody,
  EndAbTestBody,
  ListCampaignsQuery,
  SetModeBody,
  UpdateCampaignBody,
} from "../dto/outreach.dto.js";
import { CampaignsService } from "../services/campaigns.service.js";
import type { Readiness } from "../domain/automatic.js";
import { AutomaticService } from "../services/automatic.service.js";
import { DraftGenerationService } from "../services/draft-generation.service.js";

/** Only the fields the request sent (validated DTOs carry the rest as undefined). */
const given = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]-?: Exclude<T[K], undefined>;
  };

const DEFAULTS = { dailyCap: 25, sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 16 };

@Controller({ path: "outreach/campaigns", version: "1" })
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly generation: DraftGenerationService,
    private readonly automatic: AutomaticService,
  ) {}

  @Get()
  list(@Query() q: ListCampaignsQuery): Promise<CampaignView[]> {
    return this.campaigns.list(q.projectSlug);
  }

  @Post()
  create(@Body() body: CreateCampaignBody, @CurrentAdmin() admin: CurrentAdminUser): Promise<CampaignView> {
    const { projectSlug, ...rest } = body;
    return this.campaigns.create(projectSlug, { ...DEFAULTS, ...given(rest) }, admin.email);
  }

  @Get(":id")
  get(@Param("id", ParseUUIDPipe) id: string): Promise<CampaignView> {
    return this.campaigns.get(id);
  }

  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateCampaignBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<CampaignView> {
    return this.campaigns.update(id, given(body), admin.email);
  }

  @Post(":id/activate")
  @HttpCode(200)
  activate(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<CampaignView> {
    return this.campaigns.setStatus(id, "active", admin.email);
  }

  @Post(":id/pause")
  @HttpCode(200)
  pause(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<CampaignView> {
    return this.campaigns.setStatus(id, "paused", admin.email);
  }

  /**
   * Queues draft creation for every eligible hiring contact of a fresh posting, and the call list. Nothing is sent.
   * Runs in the worker; the campaign's `generation` shows progress and the result.
   */
  @Post(":id/drafts")
  @HttpCode(202)
  generate(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<CampaignView> {
    return this.generation.request(id, admin.email);
  }

  /** Whether the campaign may switch to automatic mode, with its bounce, reply and unsubscribe rates. */
  @Get(":id/automatic")
  readiness(@Param("id", ParseUUIDPipe) id: string): Promise<Readiness> {
    return this.automatic.readiness(id);
  }

  /** Automatic needs a super admin and a ready campaign; switching back to approval is open to every admin, at once. */
  @Post(":id/mode")
  @HttpCode(200)
  setMode(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: SetModeBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<{ campaign: CampaignView; draftsBackToQueue: number }> {
    return this.automatic.setMode(id, body.mode, admin);
  }

  @Get(":id/results")
  results(
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<AbResult & { abTestActive: boolean; abWinner: "A" | "B" | null }> {
    return this.campaigns.results(id);
  }

  @Post(":id/ab-test/end")
  @SuperAdmin()
  @HttpCode(200)
  endAbTest(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: EndAbTestBody,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<CampaignView> {
    return this.campaigns.endAbTest(id, body.winner, admin.email);
  }
}
