import { Controller, Get, Res, VERSION_NEUTRAL } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "../auth/public.decorator.js";
import { HealthService, type HealthReport } from "./health.service.js";

@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly health: HealthService) {}

  // Public: used by Railway health checks and uptime monitors; reveals only up/down states.
  @Public()
  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<HealthReport> {
    const report = await this.health.check();
    res.status(report.status === "ok" ? 200 : 503);
    return report;
  }
}
