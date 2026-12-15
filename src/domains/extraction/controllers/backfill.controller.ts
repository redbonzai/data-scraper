import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { CurrentAdmin, type CurrentAdminUser } from "@core/auth";
import type { BackfillPlan, BackfillResult } from "../domain/backfill.js";
import { BackfillService } from "../services/backfill.service.js";

@Controller({ path: "backfill", version: "1" })
export class BackfillController {
  constructor(private readonly backfill: BackfillService) {}

  @Get()
  plan(): Promise<BackfillPlan> {
    return this.backfill.plan();
  }

  @Post()
  @HttpCode(202)
  run(@CurrentAdmin() admin: CurrentAdminUser): Promise<BackfillResult> {
    return this.backfill.run(admin.email);
  }
}
