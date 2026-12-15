import { mock } from "jest-mock-extended";
import type { TransactionRunner } from "@core/database";
import { SuppressionMatcher, type SuppressionsService } from "@domains/compliance";
import type { SitesService } from "@domains/crawling";
import type { ExtractionService } from "@domains/extraction";
import type { LeadRepository } from "@domains/leads/repositories/lead.repository";
import { LeadsService } from "@domains/leads/services/leads.service";
import type { ProjectsService } from "@domains/projects";

describe("LeadsService hiring contacts", () => {
  const input = {
    domain: "HEB.com",
    companyName: "H-E-B",
    projectSlug: "warehousejobs",
    source: "enrichment" as const,
    name: "Jordan Reyes",
    title: "Recruiter",
    email: "jordan@heb.com",
    phone: "+15125550100",
    linkedinUrl: null,
    country: "US",
    provenance: {
      pageId: null,
      url: null,
      source: "enrichment" as const,
      confidence: 0.9,
      evidence: "Apollo",
      observedAt: "x",
    },
  };
  function make(
    regions: unknown,
    suppressions: { kind: "email" | "phone" | "domain"; value: string }[] = [],
  ) {
    const repo = mock<LeadRepository>();
    repo.saveHiringContact.mockResolvedValue({ companyId: "c1", contactId: "k1" });
    const projects = mock<ProjectsService>();
    projects.get.mockImplementation(async () =>
      regions instanceof Error ? Promise.reject(regions) : ({ regions } as never),
    );
    const supp = mock<SuppressionsService>();
    supp.matcher.mockResolvedValue(new SuppressionMatcher(suppressions));
    const svc = new LeadsService(
      repo,
      mock<ExtractionService>(),
      mock<SitesService>(),
      projects,
      supp,
      mock<TransactionRunner>(),
      () => new Date("2026-12-15T00:00:00Z"),
    );
    return { svc, repo };
  }

  it("keeps people in a full region and flags suppressed details", async () => {
    const { svc, repo } = make(
      [{ code: "US", enabled: true, personalData: "full" }],
      [{ kind: "email", value: "jordan@heb.com" }],
    );
    expect(await svc.saveHiringContact(input)).toEqual({ companyId: "c1", contactId: "k1" });
    expect(repo.saveHiringContact).toHaveBeenCalledWith(
      expect.objectContaining({ domain: "heb.com" }),
      { region: "US", personalData: "full" },
      { email: true, phone: false, domain: false },
      new Date("2026-12-15T00:00:00Z"),
    );
  });

  it("falls back to generic inboxes only when the project's regions can't be read", async () => {
    const { svc, repo } = make(new Error("no project"), [{ kind: "domain", value: "heb.com" }]);
    await svc.saveHiringContact({ ...input, email: null, phone: null });
    expect(repo.saveHiringContact).toHaveBeenCalledWith(
      expect.anything(),
      { region: "US", personalData: "generic_inboxes_only" },
      { email: false, phone: false, domain: true },
      expect.any(Date),
    );
  });

  it("ranks the site's people by title", async () => {
    const { svc, repo } = make([]);
    repo.hiringOptions.mockResolvedValueOnce({
      companyId: "c1",
      companyName: "H-E-B",
      people: [
        { contactId: "a", name: "Al", title: "CFO", email: "al@heb.com", phone: null },
        { contactId: "b", name: "Bo", title: "Recruiter", email: "bo@heb.com", phone: null },
      ],
      hiringInboxes: [],
      generalInboxes: [],
      phone: null,
    });
    expect((await svc.hiringOptions("HEB.com", ["recruiter"]))?.people.map((p) => p.name)).toEqual([
      "Bo",
      "Al",
    ]);
    expect(repo.hiringOptions).toHaveBeenCalledWith("heb.com");
    repo.hiringOptions.mockResolvedValueOnce(null);
    expect(await svc.hiringOptions("x.com", [])).toBeNull();
  });
});
