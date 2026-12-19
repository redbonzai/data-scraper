import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { CurrentAdmin, type CurrentAdminUser } from "@core/auth";
import type { Env } from "@core/config";
import type { Mailbox } from "../domain/views.js";
import { ConnectMailboxQuery } from "../dto/outreach.dto.js";
import { MAILBOX_STATE_COOKIE, MailboxesService, type Sender } from "../services/mailboxes.service.js";
import { OutreachLinksService } from "../services/links.service.js";
import { SendingService } from "../services/sending.service.js";

const COOKIE_PATH = "/api/v1/outreach/mailboxes";

/**
 * Senders' mailboxes. Connecting is a browser round trip through Google: `connect` redirects there and Google returns
 * to `google/callback`. Both are GET requests from the signed-in admin's browser, so they carry the session cookie;
 * the signed state cookie and PKCE tie the two together.
 */
@Controller({ path: "outreach/mailboxes", version: "1" })
export class MailboxesController {
  constructor(
    private readonly mailboxes: MailboxesService,
    private readonly sending: SendingService,
    private readonly links: OutreachLinksService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Senders and their mailboxes, and whether sending is switched on (providers.yaml outreach.gmail.enabled). */
  @Get()
  async list(): Promise<{ sendingEnabled: boolean; fake: boolean; senders: Sender[] }> {
    return {
      sendingEnabled: this.sending.enabled,
      fake: this.mailboxes.fake,
      senders: await this.mailboxes.senders(),
    };
  }

  @Get("connect")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async connect(
    @Query() q: ConnectMailboxQuery,
    @CurrentAdmin() admin: CurrentAdminUser,
    @Res() res: Response,
  ): Promise<void> {
    const { url, cookie } = await this.mailboxes.start(q.email, admin.email);
    res.cookie(MAILBOX_STATE_COOKIE, cookie, {
      httpOnly: true,
      secure: this.config.get("NODE_ENV", { infer: true }) === "production",
      sameSite: "lax",
      path: COOKIE_PATH,
      maxAge: 10 * 60_000,
    });
    res.redirect(302, url);
  }

  @Get("google/callback")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async callback(
    @Query() q: { code?: string; state?: string; error?: string },
    @Req() req: Request,
    @CurrentAdmin() admin: CurrentAdminUser,
    @Res() res: Response,
  ): Promise<void> {
    const cookies = req.cookies as Record<string, string | undefined>;
    const result = await this.mailboxes.callback(
      {
        ...(typeof q.code === "string" ? { code: q.code } : {}),
        ...(typeof q.state === "string" ? { state: q.state } : {}),
        ...(typeof q.error === "string" ? { error: q.error } : {}),
      },
      cookies[MAILBOX_STATE_COOKIE],
      admin.email,
    );
    res.clearCookie(MAILBOX_STATE_COOKIE, { path: COOKIE_PATH });
    const qs = result.ok ? `connected=${encodeURIComponent(result.email)}` : `error=${result.error}`;
    res.redirect(302, this.links.appUrl(`/settings/mailboxes?${qs}`));
  }

  @Post(":id/disconnect")
  @HttpCode(200)
  disconnect(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<Mailbox> {
    return this.mailboxes.disconnect(id, admin.email);
  }

  /** Sends a test email from the mailbox to the signed-in admin's own address. */
  @Post(":id/test")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 3 } })
  test(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() _body: unknown,
    @CurrentAdmin() admin: CurrentAdminUser,
  ): Promise<{ to: string }> {
    return this.mailboxes.testSend(id, admin.email);
  }
}
