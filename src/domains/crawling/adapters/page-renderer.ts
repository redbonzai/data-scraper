import { Logger } from "@nestjs/common";
import { chromium, type Browser } from "playwright-core";

export interface RenderedPage {
  html: string;
  status: number;
}

/** Port: loads a page in a headless browser for sites whose content needs JavaScript. */
export interface PageRenderer {
  readonly available: boolean;
  render(url: string, userAgent: string, timeoutMs: number): Promise<RenderedPage | null>;
}

/** Used when BROWSER_WS_ENDPOINT is not set: script-only pages are stored as fetched. */
export class NoopRenderer implements PageRenderer {
  readonly available = false;
  render(): Promise<null> {
    return Promise.resolve(null);
  }
}

/**
 * Renders through a remote Chrome over the DevTools protocol (e.g. a Browserless service), so the worker image
 * stays small. Images, fonts and media are not loaded. One shared connection, reopened only if it drops or
 * could not be opened.
 */
export class RemoteBrowserRenderer implements PageRenderer {
  readonly available = true;
  private readonly logger = new Logger(RemoteBrowserRenderer.name);
  private browser: Promise<Browser> | null = null;

  constructor(private readonly endpoint: string) {}

  async render(url: string, userAgent: string, timeoutMs: number): Promise<RenderedPage | null> {
    try {
      const browser = await this.connect();
      const context = await browser.newContext({ userAgent, javaScriptEnabled: true });
      try {
        const page = await context.newPage();
        await page.route("**/*", (route) =>
          ["image", "font", "media"].includes(route.request().resourceType())
            ? route.abort()
            : route.continue(),
        );
        const res = await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
        return { html: await page.content(), status: res?.status() ?? 200 };
      } finally {
        await context.close();
      }
    } catch (err) {
      this.logger.warn(`Rendering ${url} failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private connect(): Promise<Browser> {
    this.browser ??= chromium.connectOverCDP(this.endpoint).then(
      (b) => {
        b.on("disconnected", () => (this.browser = null));
        return b;
      },
      (err: unknown) => {
        this.browser = null; // couldn't connect: try again on the next page
        throw err;
      },
    );
    return this.browser;
  }
}
