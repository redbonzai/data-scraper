import { Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Throttle } from "@nestjs/throttler";
import type { CookieOptions, Request, Response } from "express";
import type { Env } from "../config/env.schema.js";
import { ConfigError, NotFoundError } from "../error/app-error.js";
import { ACCESS_POLICY, AccessPolicyPort, type AdminUserView } from "./access-policy.port.js";
import { OIDC_TTL_MS, AuthService } from "./auth.service.js";
import { OIDC_COOKIE, SESSION_COOKIE, type CurrentAdminUser } from "./auth.types.js";
import { CurrentAdmin } from "./decorators.js";
import { Public } from "./public.decorator.js";

@Controller({ path: "auth", version: "1" })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private cookieOptions(maxAge: number, path = "/"): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get("NODE_ENV", { infer: true }) === "production",
      sameSite: "lax",
      path,
      maxAge,
    };
  }

  private appUrl(path: string): string {
    return `${this.config.get("APP_BASE_URL", { infer: true }).replace(/\/$/, "")}${path}`;
  }

  // Public: starts sign-in for visitors who have no session yet.
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Get("google/start")
  start(@Query("returnTo") returnTo: string | undefined, @Res() res: Response): void {
    let started: { url: string; cookie: string };
    try {
      started = this.auth.start(returnTo);
    } catch (err) {
      if (err instanceof ConfigError) return res.redirect(302, this.appUrl("/sign-in?error=not_configured"));
      throw err;
    }
    const { url, cookie } = started;
    res.cookie(OIDC_COOKIE, cookie, this.cookieOptions(OIDC_TTL_MS, "/api/v1/auth"));
    res.redirect(302, url);
  }

  // Public: Google redirects here; the signed state cookie and PKCE verifier authenticate the round trip.
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Get("google/callback")
  async callback(
    @Query() q: { code?: string; state?: string; error?: string },
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const cookies = req.cookies as Record<string, string | undefined>;
    const result = await this.auth.callback(q, cookies[OIDC_COOKIE], {
      ...(req.headers["user-agent"] ? { userAgent: req.headers["user-agent"] } : {}),
      ...(req.ip ? { ip: req.ip } : {}),
    });
    res.clearCookie(OIDC_COOKIE, { path: "/api/v1/auth" });
    if (!result.ok) return res.redirect(302, this.appUrl(`/sign-in?error=${result.error}`));
    res.cookie(SESSION_COOKIE, result.token, this.cookieOptions(result.expiresAt.getTime() - Date.now()));
    res.redirect(302, this.appUrl(result.returnTo));
  }

  @Post("logout")
  @HttpCode(204)
  async logout(
    @CurrentAdmin() admin: CurrentAdminUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.signOut(admin.sessionId, admin.email);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }
}

@Controller({ path: "me", version: "1" })
export class MeController {
  constructor(@Inject(ACCESS_POLICY) private readonly policy: AccessPolicyPort) {}

  @Get()
  async me(
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<{ user: AdminUserView; sessionExpiresAt: Date }> {
    const user = await this.policy.findAdminUser(admin.id);
    if (!user) throw new NotFoundError("AdminUser", admin.id);
    return { user: { ...user, superAdmin: admin.superAdmin }, sessionExpiresAt: admin.sessionExpiresAt };
  }
}
