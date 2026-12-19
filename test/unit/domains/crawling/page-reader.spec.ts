import { mock } from "jest-mock-extended";
import type { FetchOutcome, PoliteFetchService } from "@core/fetch";
import type { PageRenderer } from "../../../../src/domains/crawling/adapters/page-renderer";
import { PageReader } from "../../../../src/domains/crawling/services/page-reader.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const ok = (body: string, contentType: string | null = "text/html"): FetchOutcome => ({
  kind: "ok",
  url: "https://a.test/",
  finalUrl: "https://a.test/jobs",
  status: 200,
  contentType,
  body,
  bytes: body.length,
});
const scripted = '<div id="root"></div><script src="a.js"></script><script src="b.js"></script>';

describe("PageReader", () => {
  const reader = (
    out: FetchOutcome,
    renderer: PageRenderer,
    renderJs: "auto" | "never" | "always" = "auto",
  ) => {
    const fetcher = mock<PoliteFetchService>();
    fetcher.get.mockResolvedValue(out);
    return new PageReader(
      fetcher,
      makeProvidersConfig((c) => {
        c.crawler.render_js = renderJs;
      }),
      renderer,
    );
  };
  const none: PageRenderer = { available: false, render: () => Promise.resolve(null) };
  const browser = (html: string | null): PageRenderer => ({
    available: true,
    render: jest.fn(() => Promise.resolve(html === null ? null : { html, status: 200 })),
  });

  it("reads through the polite fetcher and explains every failure", async () => {
    expect(await reader(ok("<p>Jobs</p>"), none).read("https://a.test/")).toEqual({
      kind: "ok",
      url: "https://a.test/jobs",
      html: "<p>Jobs</p>",
      rendered: false,
    });
    const cases: [FetchOutcome, string, string][] = [
      [{ kind: "blocked_robots", url: "u" }, "blocked", "robots.txt does not allow it"],
      [
        { kind: "blocked_unsafe", url: "u", reason: "private address" },
        "blocked",
        "unsafe address (private address)",
      ],
      [{ kind: "network_error", url: "u", message: "reset" }, "failed", "reset"],
      [{ kind: "http_error", url: "u", status: 404 }, "failed", "HTTP 404"],
      [{ kind: "too_large", url: "u" } as FetchOutcome, "failed", "the page is too large"],
      [ok("%PDF", "application/pdf"), "failed", "not an HTML page (application/pdf)"],
    ];
    for (const [out, kind, reason] of cases)
      expect(await reader(out, none).read("u")).toMatchObject({ kind, reason });
  });

  it("renders a page drawn by JavaScript when a renderer is configured, and only then", async () => {
    const b = browser("<a href='/job/1'>Picker</a>");
    expect(await reader(ok(scripted), b).read("https://a.test/")).toMatchObject({
      rendered: true,
      html: "<a href='/job/1'>Picker</a>",
    });
    const plain = browser("x");
    expect(
      await reader(ok("<p>" + "text ".repeat(100) + "</p>"), plain).read("https://a.test/"),
    ).toMatchObject({ rendered: false });
    expect(plain.render).not.toHaveBeenCalled();
    expect(await reader(ok(scripted), browser(null)).read("https://a.test/")).toMatchObject({
      rendered: false,
      html: scripted,
    });
    expect(reader(ok(scripted), browser("x"), "never").canRender).toBe(false);
    expect(reader(ok(scripted), none).canRender).toBe(false);
    expect(PageReader.looksScripted(scripted, "https://a.test/")).toBe(true);
  });
});
