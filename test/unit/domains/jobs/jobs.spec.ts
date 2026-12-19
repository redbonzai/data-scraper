import type { CompanyJobsService } from "@domains/jobs/services/company-jobs.service";
import { mock, type MockProxy } from "jest-mock-extended";
import { SuppressionMatcher, type SuppressionsService } from "@domains/compliance";
import type { JobPostingFoundPayload } from "@domains/discovery";
import { JobPostingsController } from "@domains/jobs/controllers/job-postings.controller";
import { freshnessIn, type JobPosting } from "@domains/jobs/domain/job-posting";
import type { JobPostingRepository } from "@domains/jobs/repositories/job-posting.repository";
import type { HiringContactRepository } from "@domains/jobs/repositories/hiring-contact.repository";
import type { HiringContactsService } from "@domains/jobs/services/hiring-contacts.service";
import { JobPostingsService } from "@domains/jobs/services/job-postings.service";
import { JobsHandlers } from "@domains/jobs/services/jobs.handlers";
import type { LeadsService } from "@domains/leads";
import type { ProjectConfig, ProjectsService } from "@domains/projects";

const found = {
  projectSlug: "w",
  companyDomain: "acme.com",
  contactName: "Dana",
  contactEmail: "dana@acme.com",
  contactPhone: "+17135550142",
  postedOn: "2026-12-14",
} as JobPostingFoundPayload;
const posting = (o: Partial<JobPosting> = {}) =>
  ({ id: "j1", projectSlug: "w", companyDomain: "acme.com", postedOn: "2026-12-14", ...o }) as JobPosting;

describe("JobPostingsService", () => {
  let repo: MockProxy<JobPostingRepository>;
  let suppressions: MockProxy<SuppressionsService>;
  let svc: JobPostingsService;
  let hiring: MockProxy<HiringContactRepository>;
  let contacts: MockProxy<HiringContactsService>;
  let companyJobs: MockProxy<CompanyJobsService>;
  let now: Date;
  beforeEach(() => {
    repo = mock();
    suppressions = mock();
    suppressions.matcher.mockResolvedValue(new SuppressionMatcher([]));
    const projects = mock<ProjectsService>();
    projects.getConfig.mockResolvedValue({
      directed_searches: { timezone: "America/Chicago", max_age_days: 7 },
    } as ProjectConfig);
    const leads = mock<LeadsService>();
    leads.companyIdsByDomain.mockResolvedValue(new Map([["acme.com", "c1"]]));
    now = new Date("2026-12-15T18:00:00Z");
    hiring = mock();
    hiring.findMany.mockResolvedValue(new Map());
    contacts = mock();
    companyJobs = mock();
    svc = new JobPostingsService(repo, projects, leads, suppressions, hiring, () => now);
  });

  it("drops a posting from the fresh list as days pass, without touching it", async () => {
    repo.findById.mockResolvedValue(posting({ postedOn: "2026-12-09" }));
    expect((await svc.get("j1")).freshness).toBe("fresh");
    now = new Date("2026-12-16T18:00:00Z");
    expect((await svc.get("j1")).freshness).toBe("stale");
    expect(freshnessIn("2027-01-01", { from: "2026-12-09", to: "2026-12-15" })).toBe("undated");
    repo.findById.mockResolvedValue(null);
    await expect(svc.get("x")).rejects.toThrow("JobPosting");
  });
  it("links companies by domain", async () => {
    repo.list.mockResolvedValue({
      rows: [
        posting(),
        posting({ companyDomain: null, postedOn: null }),
        posting({ companyDomain: "x.com" }),
      ],
      total: 3,
    });
    const r = await new JobPostingsController(svc, contacts).list({
      projectSlug: "w",
      company: "",
      q: "fork",
      hasContact: false,
    });
    expect(r.data.map((d) => [d.companyId, d.freshness])).toEqual([
      ["c1", "fresh"],
      [null, "undated"],
      [null, "fresh"],
    ]);
    expect(repo.list).toHaveBeenCalledWith(
      { projectSlug: "w", freshness: "fresh", q: "fork", hasContact: false },
      { from: "2026-12-09", to: "2026-12-15" },
      0,
      20,
    );
    repo.findById.mockResolvedValue(posting());
    expect((await new JobPostingsController(svc, contacts).get("j1")).id).toBe("j1");
  });
  it.each([
    [[], ["Dana", "dana@acme.com", "+17135550142"]],
    [[{ kind: "email", value: "dana@acme.com" }], ["Dana", null, "+17135550142"]],
    [
      [
        { kind: "email", value: "dana@acme.com" },
        { kind: "phone", value: "+17135550142" },
      ],
      [null, null, null],
    ],
    [[{ kind: "domain", value: "acme.com" }], [null, null, null]],
  ] as const)("never stores suppressed contact details (%j)", async (list, expected) => {
    suppressions.matcher.mockResolvedValue(new SuppressionMatcher([...list]));
    await new JobsHandlers(svc, contacts, companyJobs).onJobPostingFound({ payload: found } as never);
    const d = repo.save.mock.calls[0][0];
    expect([d.contactName, d.contactEmail, d.contactPhone]).toEqual(expected);
  });
  it("reads a crawled company's jobs next, without looking up a hiring contact", async () => {
    await new JobsHandlers(svc, contacts, companyJobs).onSiteCrawled({
      payload: { siteId: "s1", domain: "acme.com", pagesFetched: 4 },
    } as never);
    expect(companyJobs.enqueue).toHaveBeenCalledWith("s1");
    expect(contacts.enqueueIfFresh).not.toHaveBeenCalled();
  });
  it("removes a contact suppressed later", async () => {
    await new JobsHandlers(svc, contacts, companyJobs).onSuppressionAdded({
      payload: { kind: "email", value: "dana@acme.com" },
    } as never);
    expect(repo.clearContact).toHaveBeenCalledWith("email", "dana@acme.com");
    expect(contacts.suppress).toHaveBeenCalledWith("email", "dana@acme.com");
  });
});
