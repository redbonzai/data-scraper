import { Controller, Get, HttpCode, Param, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "@core/auth";
import { PublicLinksService } from "../services/public-links.service.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>` +
  `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#222}button{font:inherit;padding:.6rem 1.2rem;border-radius:6px;border:0;background:#c2410c;color:#fff;cursor:pointer}</style></head><body>${body}</body></html>`;

/**
 * Links inside outreach email; no sign-in. The token is signed, so it can only name a real draft.
 * The unsubscribe POST also serves RFC 8058 one-click (List-Unsubscribe-Post), which mail providers call directly.
 */
@Controller({ path: "o", version: "1" })
@Public()
export class PublicLinksController {
  constructor(private readonly links: PublicLinksService) {}

  @Get("m/:token")
  async mediaKit(@Param("token") token: string, @Res() res: Response): Promise<void> {
    const url = await this.links.mediaKit(token);
    if (!url) {
      res
        .status(404)
        .type("html")
        .send(page("Link not found", "<h1>Link not found</h1><p>This link is not valid.</p>"));
      return;
    }
    res.redirect(302, url);
  }

  @Get("u/:token")
  async confirm(@Param("token") token: string, @Res() res: Response): Promise<void> {
    const email = await this.links.unsubscribeTarget(token);
    res.setHeader("Cache-Control", "no-store");
    if (!email) {
      res
        .status(404)
        .type("html")
        .send(page("Link not found", "<h1>Link not found</h1><p>This unsubscribe link is not valid.</p>"));
      return;
    }
    res
      .type("html")
      .send(
        page(
          "Unsubscribe",
          `<h1>Unsubscribe</h1><p>Stop all email from WarehouseJobs.com to <strong>${esc(email)}</strong>?</p><form method="post"><button type="submit">Unsubscribe</button></form>`,
        ),
      );
  }

  @Post("u/:token")
  @HttpCode(200)
  async unsubscribe(@Param("token") token: string, @Res() res: Response): Promise<void> {
    const email = await this.links.unsubscribe(token);
    res.setHeader("Cache-Control", "no-store");
    if (!email) {
      res
        .status(404)
        .type("html")
        .send(page("Link not found", "<h1>Link not found</h1><p>This unsubscribe link is not valid.</p>"));
      return;
    }
    res
      .type("html")
      .send(
        page(
          "Unsubscribed",
          `<h1>You're unsubscribed</h1><p>We won't email <strong>${esc(email)}</strong> again.</p>`,
        ),
      );
  }
}
