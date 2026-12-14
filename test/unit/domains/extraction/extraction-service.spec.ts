import { mergeSiteFindings, needsExtraction } from "@domains/extraction/domain/extraction";
import type { Finding } from "@domains/extraction/domain/finding";
import { ExtractionController } from "../../../../src/domains/extraction/controllers/extraction.controller";
import type { ExtractionService } from "../../../../src/domains/extraction/services/extraction.service";
import { PageExtractionsHandler } from "../../../../src/domains/extraction/services/page-extractions.handler";

const f = (
  kind: Finding["kind"],
  value: string,
  confidence: number,
  data?: Record<string, unknown>,
): Finding => ({ kind, value, confidence, data, evidence: value, method: "text" });

describe("needsExtraction", () => {
  const done = { contentHash: "h", extractorVersion: "rules-1", status: "done" as const };
  it.each([
    [null, true],
    [done, false],
    [{ ...done, status: "failed" as const }, true],
    [{ ...done, status: "skipped" as const }, true],
    [{ ...done, contentHash: "other" }, true],
    [{ ...done, extractorVersion: "rules-0" }, true],
  ])("%j → %s", (existing, expected) => expect(needsExtraction(existing, "h", "rules-1")).toBe(expected));
});

describe("mergeSiteFindings", () => {
  it("keeps the best version, merges data, lists each page once and sorts by kind then confidence", () => {
    const merged = mergeSiteFindings([
      {
        pageId: "p1",
        url: "u1",
        pageType: "home",
        findings: [
          f("phone", "+1", 0.8, { role: "sales" }),
          f("email", "a@x.com", 0.6),
          f("email", "a@x.com", 0.6),
        ],
      },
      {
        pageId: "p2",
        url: "u2",
        pageType: "contact",
        findings: [
          f("phone", "+1", 0.95, { fax: false }),
          f("company_name", "X", 0.7),
          f("email", "b@x.com", 0.9),
          f("social", "s", 0.9),
        ],
      },
    ]);
    expect(merged.map((m) => m.value)).toEqual(["X", "b@x.com", "a@x.com", "+1", "s"]);
    const phone = merged.find((m) => m.value === "+1")!;
    expect(phone).toMatchObject({ confidence: 0.95, data: { role: "sales", fax: false } });
    expect(phone.sources.map((s) => s.pageId)).toEqual(["p1", "p2"]);
    expect(merged.find((m) => m.value === "a@x.com")!.sources).toHaveLength(1);
    expect(merged.find((m) => m.value === "s")!.data).toBeUndefined();
  });
});

describe("extraction entry points", () => {
  const service = {
    extractPage: jest.fn(),
    extractSite: jest.fn().mockResolvedValue("site"),
    siteFindings: jest.fn().mockResolvedValue("findings"),
  };

  it("extracts each fetched page", async () => {
    const payload = {
      pageId: "p",
      siteId: "s",
      domain: "d.com",
      url: "u",
      pageType: "home",
      contentHash: "h",
      storageKey: "k",
      rendered: false,
    };
    await new PageExtractionsHandler(service as unknown as ExtractionService).onPageFetched({
      payload,
    } as never);
    expect(service.extractPage).toHaveBeenCalledWith({
      pageId: "p",
      siteId: "s",
      domain: "d.com",
      url: "u",
      pageType: "home",
      contentHash: "h",
      storageKey: "k",
    });
  });

  it("serves findings and re-extraction", async () => {
    const c = new ExtractionController(service as unknown as ExtractionService);
    await expect(c.findings("id")).resolves.toBe("findings");
    await expect(c.extract("id")).resolves.toBe("site");
  });
});
