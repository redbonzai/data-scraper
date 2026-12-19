import { Inject, Injectable } from "@nestjs/common";
import { ProvidersConfigService } from "@core/config";
import { PoliteFetchService, type FetchOutcome } from "@core/fetch";
import type { PageRenderer } from "../adapters/page-renderer.js";
import { PAGE_RENDERER } from "../crawling.tokens.js";
import { needsRendering, parseHtml } from "../domain/pages.js";

export type ReadPage =
  | { kind: "ok"; url: string; html: string; rendered: boolean }
  | { kind: "blocked"; url: string; reason: string }
  | { kind: "failed"; url: string; reason: string };

/**
 * Reads one page the way the crawler does (Decision 0005): through the robots-aware, paced fetcher, then a headless
 * browser only when the page is drawn by JavaScript and a renderer is configured (crawler.render_js). For other
 * contexts that read pages outside a site crawl, such as a company's job boards.
 */
@Injectable()
export class PageReader {
  constructor(
    private readonly fetcher: PoliteFetchService,
    private readonly providers: ProvidersConfigService,
    @Inject(PAGE_RENDERER) private readonly renderer: PageRenderer,
  ) {}

  /** True when pages drawn by JavaScript can be rendered (BROWSER_WS_ENDPOINT is set and render_js allows it). */
  get canRender(): boolean {
    return this.renderer.available && this.providers.config.crawler.render_js !== "never";
  }

  async read(url: string): Promise<ReadPage> {
    const out: FetchOutcome = await this.fetcher.get(url);
    switch (out.kind) {
      case "blocked_robots":
        return { kind: "blocked", url, reason: "robots.txt does not allow it" };
      case "blocked_unsafe":
        return { kind: "blocked", url, reason: `unsafe address (${out.reason})` };
      case "network_error":
        return { kind: "failed", url, reason: out.message };
      case "http_error":
        return { kind: "failed", url, reason: `HTTP ${out.status}` };
      case "too_large":
        return { kind: "failed", url, reason: "the page is too large" };
      case "ok":
        break;
    }
    if (out.contentType && !/html|xml/i.test(out.contentType))
      return { kind: "failed", url, reason: `not an HTML page (${out.contentType.split(";")[0]})` };
    const cfg = this.providers.config.crawler;
    const page = { kind: "ok" as const, url: out.finalUrl, html: out.body, rendered: false };
    if (!this.canRender) return page;
    if (cfg.render_js === "auto" && !needsRendering(out.body, parseHtml(out.body, out.finalUrl))) return page;
    const rendered = await this.renderer.render(out.finalUrl, cfg.user_agent, cfg.page_timeout_ms);
    return rendered ? { ...page, html: rendered.html, rendered: true } : page;
  }

  /** True when the page looks drawn by JavaScript (little text, scripts): reading it needs the renderer. */
  static looksScripted(html: string, url: string): boolean {
    return needsRendering(html, parseHtml(html, url));
  }
}
