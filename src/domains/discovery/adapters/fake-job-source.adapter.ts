import type { RawPosting } from "../domain/posting.js";
import type { JobSourceAdapter, JobSourceContext, JobSourceItem } from "./job-source.port.js";

/**
 * Deterministic offline source for tests and local demos (SEARCH_FAKE=true; refused in production): one opening
 * posted today, one on the first day of the window, one the day before it, one undated, one in Canada and one that
 * is not a warehouse job. Each names its employer's website, as real job boards often do. URLs use the reserved .test
 * TLD.
 */
export class FakeJobSourceAdapter implements JobSourceAdapter {
  readonly type = "fake" as const;

  constructor(
    private readonly sourceName: string,
    private readonly companyName: string | null,
  ) {}

  async *postings(ctx: JobSourceContext): AsyncGenerator<JobSourceItem> {
    const slug = this.sourceName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const before = new Date(`${ctx.window.from}T00:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    const company = this.companyName ?? "Acme Distribution";
    const companyUrl = `https://${company.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.test/`;
    const job = (n: number, title: string, o: Partial<RawPosting>): RawPosting => ({
      externalId: `${slug}-${n}`,
      url: `https://${slug}.test/jobs/${n}`,
      title,
      companyName: company,
      city: "Houston",
      state: "TX",
      country: "US",
      posted: ctx.window.to,
      updated: null,
      employmentType: "FULL_TIME",
      text: "Load and unload trucks in our warehouse and distribution center.",
      companyUrl,
      ...o,
    });
    const jobs = [
      job(1, "Warehouse Associate", {
        text: `Load trucks in our warehouse. Contact Dana Reyes at dana.reyes@${slug}.test or (713) 555-0142.`,
      }),
      job(2, "Forklift Operator - Warehouse", { posted: ctx.window.from, city: "Dallas" }),
      job(3, "Warehouse Supervisor", { posted: before.toISOString().slice(0, 10) }),
      job(4, "Warehouse Picker", { posted: null, updated: ctx.window.to }),
      job(5, "Warehouse Lead", { country: "CA", state: "ON", city: "Toronto" }),
      job(6, "Registered Nurse", { text: "Care for patients in our clinic." }),
    ];
    yield { kind: "request", metered: false };
    for (const [i, posting] of jobs.entries()) {
      if (i >= ctx.maxRequests) return;
      const version = String(posting.posted ?? posting.updated ?? "");
      if (await ctx.isKnown(posting.url, version)) yield { kind: "unchanged" };
      else yield { kind: "posting", url: posting.url, version, posting };
    }
  }
}
