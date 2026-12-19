import type { ConfigService } from "@nestjs/config";
import type { Env, ProvidersConfigService } from "@core/config";
import { ConflictError, ValidationError } from "@core/error";
import { ApolloContactFinder } from "@domains/enrichment/adapters/apollo.adapter";
import { EnrichmentError } from "@domains/enrichment/adapters/contact-finder.port";
import { FakeContactFinder } from "@domains/enrichment/adapters/fake-contact-finder";
import { EnrichmentController } from "@domains/enrichment/controllers/enrichment.controller";
import {
  locationTiers,
  rankCandidates,
  searchKey,
  usableEmail,
  type RevealedPerson,
} from "@domains/enrichment/domain/people";
import type {
  EnrichmentLookupRecord,
  EnrichmentLookupRepository,
} from "@domains/enrichment/repositories/enrichment-lookup.repository";
import { EnrichmentService } from "@domains/enrichment/services/enrichment.service";

const person = (o: Partial<RevealedPerson> = {}): RevealedPerson => ({
  id: "p1",
  name: "Jordan Reyes",
  title: "Recruiter",
  email: "jordan@acme.com",
  emailStatus: "verified",
  linkedinUrl: null,
  city: null,
  state: null,
  country: null,
  organizationDomain: "acme.com",
  ...o,
});

describe("people rules", () => {
  it("looks near the job first: city, then state, then anywhere", () => {
    expect(locationTiers("Austin", "TX", "US")).toEqual([["Austin, Texas, US"], ["Texas, US"], []]);
    expect(locationTiers(null, "tx", null)).toEqual([["Texas, US"], []]);
    expect(locationTiers("Austin", null, "US")).toEqual([[]]);
    expect(locationTiers("Toronto", "ON", "CA")).toEqual([["CA"], []]);
  });

  it("ranks by the earliest wanted title and drops people without an email", () => {
    const c = (id: string, title: string | null, hasEmail = true) => ({
      id,
      firstName: id,
      lastNameMasked: null,
      title,
      hasEmail,
    });
    const ranked = rankCandidates(
      [
        c("a", "Accountant"),
        c("b", "Warehouse Manager"),
        c("c", "Sr. Recruiter"),
        c("d", "Recruiter", false),
        c("e", null),
      ],
      ["recruiter", "warehouse manager"],
    );
    expect(ranked.map((r) => r.id)).toEqual(["c", "b", "a", "e"]);
  });

  it("accepts only verified emails at the company's own domain", () => {
    expect(usableEmail(person(), "acme.com")).toBe("jordan@acme.com");
    expect(usableEmail(person({ email: "Jordan@Mail.Acme.com" }), "www.acme.com")).toBe(
      "jordan@mail.acme.com",
    );
    expect(usableEmail(person({ emailStatus: "unverified" }), "acme.com")).toBeNull();
    expect(usableEmail(person({ email: "jordan@gmail.com" }), "acme.com")).toBeNull();
    expect(usableEmail(person({ email: null }), "acme.com")).toBeNull();
    expect(usableEmail(person({ email: "@acme.com" }), "acme.com")).toBeNull();
  });

  it("keys searches regardless of title order or case", () => {
    expect(searchKey({ domain: "ACME.com", titles: ["HR", "recruiter"], locations: [] })).toBe(
      searchKey({ domain: "acme.com", titles: ["Recruiter", "hr"], locations: [] }),
    );
  });
});

describe("ApolloContactFinder", () => {
  const res = (status: number, body: unknown) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  it("searches people at the domain with titles, places and verified emails only, then reveals by id", async () => {
    const fetchFn = jest
      .fn<Promise<Response>, [string, RequestInit?]>()
      .mockResolvedValueOnce(
        res(200, {
          people: [
            {
              id: "a1",
              first_name: "Jordan",
              last_name_obfuscated: "Re***s",
              title: "Recruiter",
              has_email: true,
            },
            { id: "a2" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        res(200, {
          person: {
            id: "a1",
            first_name: "Jordan",
            last_name: "Reyes",
            title: "Recruiter",
            email: "jordan@acme.com",
            email_status: "verified",
            organization: { primary_domain: "acme.com" },
          },
        }),
      )
      .mockResolvedValueOnce(res(200, { person: null }));
    const apollo = new ApolloContactFinder("k3y", fetchFn);
    const people = await apollo.searchPeople({
      domain: "acme.com",
      titles: ["recruiter", "hr manager"],
      locations: ["Texas, US"],
    });
    expect(people).toEqual([
      { id: "a1", firstName: "Jordan", lastNameMasked: "Re***s", title: "Recruiter", hasEmail: true },
      { id: "a2", firstName: "", lastNameMasked: null, title: null, hasEmail: false },
    ]);
    const [url, init] = fetchFn.mock.calls[0];
    const q = new URL(url).searchParams;
    expect(new URL(url).pathname).toBe("/api/v1/mixed_people/api_search");
    expect(q.getAll("q_organization_domains_list[]")).toEqual(["acme.com"]);
    expect(q.getAll("person_titles[]")).toEqual(["recruiter", "hr manager"]);
    expect(q.getAll("person_locations[]")).toEqual(["Texas, US"]);
    expect(q.getAll("contact_email_status[]")).toEqual(["verified"]);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("k3y");

    const revealed = await apollo.reveal("a1");
    expect(revealed).toEqual({
      credits: 1,
      person: expect.objectContaining({
        name: "Jordan Reyes",
        email: "jordan@acme.com",
        emailStatus: "verified",
        organizationDomain: "acme.com",
      }),
    });
    const rq = new URL(fetchFn.mock.calls[1][0]).searchParams;
    expect([rq.get("id"), rq.get("reveal_personal_emails"), rq.get("reveal_phone_number")]).toEqual([
      "a1",
      "false",
      "false",
    ]);
    expect(await apollo.reveal("gone")).toEqual({ person: null, credits: 0 });
  });

  it.each([
    [res(401, ""), "Apollo rejected the API key", false],
    [res(403, ""), "Apollo refused this request: the API key or plan does not include this endpoint", false],
    [res(429, ""), "Apollo's rate limit was reached", true],
    [
      res(
        422,
        "The maximum number of api calls allowed for api/v1/mixed_people/api_search is 600 times per hour",
      ),
      "Apollo's rate limit was reached",
      true,
    ],
    [res(500, ""), "Apollo answered HTTP 500", true],
    [res(400, ""), "Apollo answered HTTP 400", false],
    [res(200, "not json"), "Apollo answered in an unexpected format", false],
  ])("turns HTTP failures into clear errors (%#)", async (r, message, retryable) => {
    const apollo = new ApolloContactFinder("k", async () => r);
    await expect(
      apollo.searchPeople({ domain: "a.com", titles: ["x"], locations: [] }),
    ).rejects.toMatchObject({ message, retryable });
  });

  it("reports an unreachable Apollo as retryable", async () => {
    const apollo = new ApolloContactFinder("k", async () => Promise.reject(new Error("ECONNRESET")));
    await expect(apollo.reveal("x")).rejects.toMatchObject({
      message: "Apollo could not be reached",
      retryable: true,
    });
  });
});

describe("FakeContactFinder", () => {
  it("is deterministic and covers the edge cases tests need", async () => {
    const fake = new FakeContactFinder();
    expect(await fake.searchPeople({ domain: "x.nobody", titles: [], locations: [] })).toEqual([]);
    expect(
      await fake.searchPeople({ domain: "anywhere.test", titles: [], locations: ["Texas, US"] }),
    ).toEqual([]);
    expect(await fake.searchPeople({ domain: "anywhere.test", titles: [], locations: [] })).toHaveLength(3);
    expect((await fake.reveal("fake-acme.com-2")).person).toMatchObject({
      name: "Avery Moore",
      email: "avery.moore@acme.com",
      emailStatus: "verified",
    });
    expect((await fake.reveal("fake-unverified.test-1")).person?.emailStatus).toBe("unverified");
    expect(await fake.reveal("nope")).toEqual({ person: null, credits: 0 });
  });
});

/** In-memory lookup repository with real cache semantics. */
function memoryLookups() {
  const rows: (EnrichmentLookupRecord & { createdAt: Date })[] = [];
  const repo: EnrichmentLookupRepository = {
    findSince: async (provider, kind, key, since) => {
      const r = rows
        .filter((x) => x.provider === provider && x.kind === kind && x.key === key && x.createdAt >= since)
        .at(-1);
      return r ? { result: r.result, createdAt: r.createdAt } : null;
    },
    record: async (l, at) => void rows.push({ ...l, createdAt: at }),
    creditsSince: async (provider, since) =>
      rows.filter((r) => r.provider === provider && r.createdAt >= since).reduce((s, r) => s + r.credits, 0),
    creditsByRunSince: async (provider, since) => {
      const by = new Map<string, number>();
      for (const r of rows)
        if (r.provider === provider && r.createdAt >= since && r.runId && r.credits)
          by.set(r.runId, (by.get(r.runId) ?? 0) + r.credits);
      return [...by].map(([runId, credits]) => ({ runId, credits }));
    },
  };
  return { rows, repo };
}

describe("EnrichmentService", () => {
  const providers = (
    over: Partial<{
      enabled: boolean;
      credits_per_month: number;
      max_reveals_per_posting: number;
      provider: string;
    }> = {},
    key: string | null = "k",
  ) =>
    ({
      config: {
        enrichment: {
          providers: {
            apollo: {
              enabled: over.enabled ?? true,
              api_key_env: "APOLLO_API_KEY",
              credits_per_month: over.credits_per_month ?? 10,
            },
          },
          hiring_contacts: {
            provider: over.provider ?? "apollo",
            cache_days: 30,
            max_reveals_per_posting: over.max_reveals_per_posting ?? 2,
          },
        },
      },
      secret: () => key ?? undefined,
    }) as unknown as ProvidersConfigService;
  const env = (fake: boolean) => ({ get: () => fake }) as unknown as ConfigService<Env, true>;
  const query = {
    domain: "acme.com",
    titles: ["recruiter", "warehouse manager"],
    city: "Austin",
    state: "TX",
    country: "US",
    runId: "run-1",
  };
  let now = new Date("2026-12-15T12:00:00Z");
  const clock = () => now;

  /** Apollo stub over HTTP: people per location tier, reveals keyed by id. */
  function apolloHttp(peopleByLocation: Record<string, unknown[]>, reveals: Record<string, unknown>) {
    const calls: string[] = [];
    const fetchFn = async (url: string) => {
      const u = new URL(url);
      calls.push(u.pathname);
      if (u.pathname.endsWith("api_search"))
        return new Response(
          JSON.stringify({ people: peopleByLocation[u.searchParams.get("person_locations[]") ?? ""] ?? [] }),
        );
      return new Response(JSON.stringify({ person: reveals[u.searchParams.get("id")!] ?? null }));
    };
    return { calls, fetchFn };
  }
  const p = (id: string, title: string) => ({ id, first_name: id, title, has_email: true });
  const r = (id: string, email: string, status = "verified") => ({
    id,
    name: `Person ${id}`,
    title: "Recruiter",
    email,
    email_status: status,
  });

  it("searches near the job first, reveals the best match, and caches both", async () => {
    const { rows, repo } = memoryLookups();
    const http = apolloHttp(
      { "Texas, US": [p("w", "Warehouse Manager"), p("r", "Recruiter")] },
      { r: r("r", "r@acme.com") },
    );
    const svc = new EnrichmentService(repo, providers(), env(false), http.fetchFn, clock);
    const first = await svc.findHiringPerson(query);
    expect(first).toMatchObject({
      credits: 1,
      reason: null,
      person: { name: "Person r", email: "r@acme.com" },
    });
    expect(first.steps[0]).toBe("Apollo: 0 matching people at acme.com near Austin, Texas");
    expect(first.steps[1]).toBe("Apollo: 2 matching people at acme.com near Texas");
    expect(http.calls).toEqual([
      "/api/v1/mixed_people/api_search",
      "/api/v1/mixed_people/api_search",
      "/api/v1/people/match",
    ]);

    const again = await svc.findHiringPerson(query);
    expect(again).toMatchObject({ credits: 0, person: { email: "r@acme.com" } });
    expect(again.steps.at(-1)).toContain("(already known)");
    expect(http.calls).toHaveLength(3);
    expect(rows.filter((x) => x.credits > 0)).toHaveLength(1);
    expect(await svc.usage()).toMatchObject({
      usedThisMonth: 1,
      remaining: 9,
      creditsPerMonth: 10,
      configured: true,
      usingFake: false,
      byRun: [{ runId: "run-1", credits: 1 }],
    });
  });

  it("skips unverified or personal emails and stops at the reveal limit per posting", async () => {
    const { repo } = memoryLookups();
    const http = apolloHttp(
      { "Austin, Texas, US": [p("a", "Recruiter"), p("b", "Recruiter"), p("c", "Recruiter")] },
      { a: r("a", "a@acme.com", "unverified"), b: r("b", "b@gmail.com"), c: r("c", "c@acme.com") },
    );
    const svc = new EnrichmentService(
      repo,
      providers({ max_reveals_per_posting: 2 }),
      env(false),
      http.fetchFn,
      clock,
    );
    const res = await svc.findHiringPerson(query);
    expect(res).toMatchObject({
      person: null,
      credits: 2,
      reason: "Apollo's matches at acme.com had no verified work email",
    });
    expect(res.steps.filter((s) => s.includes("skipped"))).toHaveLength(2);
  });

  it("stops at the monthly credit cap", async () => {
    const { repo } = memoryLookups();
    await repo.record(
      { provider: "apollo", kind: "reveal", key: "old", result: null, credits: 10, runId: null },
      now,
    );
    const http = apolloHttp({ "Austin, Texas, US": [p("a", "Recruiter")] }, { a: r("a", "a@acme.com") });
    const svc = new EnrichmentService(
      repo,
      providers({ credits_per_month: 10 }),
      env(false),
      http.fetchFn,
      clock,
    );
    expect(await svc.findHiringPerson(query)).toMatchObject({
      person: null,
      reason: "Monthly Apollo credit cap reached (10 of 10 used)",
    });
    expect(http.calls).not.toContain("/api/v1/people/match");
    // A new month starts with a fresh budget.
    now = new Date("2027-01-02T12:00:00Z");
    expect((await svc.findHiringPerson(query)).person?.email).toBe("a@acme.com");
    now = new Date("2026-12-15T12:00:00Z");
  });

  it("explains when nobody matches, and when Apollo is off, unconfigured or unsupported", async () => {
    const { repo } = memoryLookups();
    const http = apolloHttp({}, {});
    expect(
      (
        await new EnrichmentService(repo, providers(), env(false), http.fetchFn, clock).findHiringPerson(
          query,
        )
      ).reason,
    ).toBe("Apollo has no recruiter, warehouse manager or similar with a verified email at acme.com");
    expect(
      (
        await new EnrichmentService(
          repo,
          providers({ enabled: false }),
          env(false),
          http.fetchFn,
          clock,
        ).findHiringPerson(query)
      ).reason,
    ).toBe("apollo is turned off in providers.yaml");
    expect(
      (
        await new EnrichmentService(
          repo,
          providers({}, null),
          env(false),
          http.fetchFn,
          clock,
        ).findHiringPerson(query)
      ).reason,
    ).toBe("APOLLO_API_KEY is not set");
    expect(
      (
        await new EnrichmentService(
          repo,
          providers({ provider: "hunter" }),
          env(false),
          http.fetchFn,
          clock,
        ).findHiringPerson(query)
      ).reason,
    ).toBe('No enrichment provider named "hunter" in providers.yaml');
    const unconfigured = await new EnrichmentService(
      repo,
      providers({}, null),
      env(false),
      http.fetchFn,
      clock,
    ).usage();
    expect(unconfigured).toMatchObject({ configured: false, enabled: true });
  });

  it("uses the fake when ENRICHMENT_FAKE is on, even over the cap", async () => {
    const { repo } = memoryLookups();
    const svc = new EnrichmentService(
      repo,
      providers({ credits_per_month: 0 }, null),
      env(true),
      undefined,
      clock,
    );
    const res = await svc.findHiringPerson({ ...query, domain: "heb.com" });
    expect(res.person).toMatchObject({ name: "Jordan Reyes", email: "jordan.reyes@heb.com" });
    expect(await svc.usage()).toMatchObject({ usingFake: true, configured: true });
  });

  it("turns lasting Apollo errors into a reason and rethrows temporary ones for a retry", async () => {
    const { repo } = memoryLookups();
    const denied = new EnrichmentService(
      repo,
      providers(),
      env(false),
      async () => new Response("", { status: 403 }),
      clock,
    );
    expect((await denied.findHiringPerson(query)).reason).toMatch(/refused this request/);
    const limited = new EnrichmentService(
      repo,
      providers(),
      env(false),
      async () => new Response("", { status: 429 }),
      clock,
    );
    await expect(limited.findHiringPerson(query)).rejects.toBeInstanceOf(EnrichmentError);
    const broken = new EnrichmentService(
      {
        findSince: () => Promise.reject(new Error("db down")),
        record: (l, at) => repo.record(l, at),
        creditsSince: (p, since) => repo.creditsSince(p, since),
        creditsByRunSince: (p, since) => repo.creditsByRunSince(p, since),
      } satisfies EnrichmentLookupRepository,
      providers(),
      env(false),
      async () => new Response("{}"),
      clock,
    );
    await expect(broken.findHiringPerson(query)).rejects.toThrow("db down");
  });

  it("serves usage over HTTP", async () => {
    const svc = { usage: jest.fn().mockResolvedValue("usage") };
    await expect(new EnrichmentController(svc as never).usage()).resolves.toBe("usage");
  });
});

describe("Apollo company jobs (Decision 0018: confirmed spends only)", () => {
  const providers = (creditsPerMonth = 10, enabled = true) =>
    ({
      config: {
        enrichment: {
          providers: {
            apollo: { enabled, api_key_env: "APOLLO_API_KEY", credits_per_month: creditsPerMonth },
          },
          hiring_contacts: { provider: "apollo", cache_days: 30, max_reveals_per_posting: 2 },
          credit_prices: {
            email_reveal: 1,
            phone_reveal: 8,
            organization_lookup: 1,
            organization_jobs_page: 1,
          },
        },
      },
      secret: () => "k",
    }) as unknown as ProvidersConfigService;
  const env = (fake: boolean) => ({ get: () => fake }) as unknown as ConfigService<Env, true>;
  let now = new Date("2026-12-18T12:00:00Z");
  const clock = () => now;
  /** Apollo over HTTP: the company (or none) and its job list. */
  const apollo = (org: object | null, jobs: object[] = []) => {
    const calls: { path: string; method: string; query: string }[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push({ path: u.pathname, method: init?.method ?? "GET", query: u.search });
      if (u.pathname.endsWith("/organizations/enrich"))
        return new Response(JSON.stringify({ organization: org }));
      return new Response(JSON.stringify({ organization_job_postings: jobs }));
    };
    return { calls, fetchFn };
  };
  const job = {
    id: "j1",
    title: " Warehouse Lead ",
    url: "https://www.linkedin.com/jobs/view/1",
    city: "Austin",
    state: "Texas",
    country: "United States",
    posted_at: "2026-12-15T00:00:00.000+00:00",
  };

  it("estimates 2 credits for a new company, then nothing for the rest of the day, and 1 a day after", async () => {
    const { repo, rows } = memoryLookups();
    const http = apollo({ id: "org-1", name: "Acme" }, [job]);
    const svc = new EnrichmentService(repo, providers(), env(false), http.fetchFn, clock);
    expect(await svc.companyJobsEstimate("ACME.com")).toEqual({
      credits: 2,
      creditsPerMonth: 10,
      usedThisMonth: 0,
      remaining: 10,
      available: true,
      reason: null,
      usingFake: false,
    });
    const r = await svc.companyJobs("acme.com", 2);
    expect(r).toMatchObject({ organization: { id: "org-1", name: "Acme" }, credits: 2 });
    expect(r.jobs).toEqual([
      {
        id: "j1",
        title: "Warehouse Lead",
        url: "https://www.linkedin.com/jobs/view/1",
        city: "Austin",
        state: "Texas",
        country: "United States",
        postedAt: "2026-12-15T00:00:00.000+00:00",
      },
    ]);
    expect(http.calls.map((c) => [c.method, c.path])).toEqual([
      ["GET", "/api/v1/organizations/enrich"],
      ["GET", "/api/v1/organizations/org-1/job_postings"],
    ]);
    expect(http.calls[0].query).toBe("?domain=acme.com");
    expect(rows.map((x) => [x.kind, x.key, x.credits])).toEqual([
      ["organization", "acme.com", 1],
      ["organization_jobs", "org-1", 1],
    ]);
    expect((await svc.companyJobsEstimate("acme.com")).credits).toBe(0);
    expect((await svc.companyJobs("acme.com", 0)).credits).toBe(0);
    expect(http.calls).toHaveLength(2);
    now = new Date("2026-12-19T13:00:00Z");
    expect((await svc.companyJobsEstimate("acme.com")).credits).toBe(1);
    now = new Date("2026-12-18T12:00:00Z");
  });

  it("refuses a spend that wasn't confirmed at the current price, or that would pass the monthly cap", async () => {
    const { repo } = memoryLookups();
    const http = apollo({ id: "org-1", name: "Acme" }, [job]);
    const svc = new EnrichmentService(repo, providers(1), env(false), http.fetchFn, clock);
    await expect(svc.companyJobs("acme.com", 1)).rejects.toThrow(ValidationError);
    expect(await svc.companyJobsEstimate("acme.com")).toMatchObject({
      credits: 2,
      available: false,
      reason: "Monthly Apollo credit cap reached (0 of 1 used)",
    });
    const roomy = new EnrichmentService(repo, providers(10), env(false), http.fetchFn, clock);
    await expect(roomy.companyJobs("acme.com", 1)).rejects.toThrow(
      new ConflictError("This now costs 2 Apollo credits; confirm again"),
    );
    expect(http.calls).toHaveLength(0);
  });

  it("pays once to learn Apollo doesn't know a company, then says so for free", async () => {
    const { repo } = memoryLookups();
    const http = apollo(null);
    const svc = new EnrichmentService(repo, providers(), env(false), http.fetchFn, clock);
    expect(await svc.companyJobs("nobody.com", 2)).toEqual({ organization: null, jobs: [], credits: 0 });
    expect(await svc.companyJobsEstimate("nobody.com")).toMatchObject({
      credits: 0,
      available: false,
      reason: "Apollo doesn't know nobody.com",
    });
    expect(http.calls).toHaveLength(1);
  });

  it("explains when Apollo can't be used, and turns Apollo's errors into a message for the admin", async () => {
    const { repo } = memoryLookups();
    const off = new EnrichmentService(repo, providers(10, false), env(false), apollo(null).fetchFn, clock);
    expect(await off.companyJobsEstimate("acme.com")).toMatchObject({
      available: false,
      reason: "apollo is turned off in providers.yaml",
    });
    const denied = new EnrichmentService(
      repo,
      providers(),
      env(false),
      async () => new Response("", { status: 403 }),
      clock,
    );
    await expect(denied.companyJobs("acme.com", 2)).rejects.toThrow(
      "Apollo: Apollo refused this request: the API key or plan does not include this endpoint",
    );
  });

  it("uses the fake provider in tests: warehouse jobs, no credits spent at Apollo", async () => {
    const { repo } = memoryLookups();
    const svc = new EnrichmentService(repo, providers(0), env(true), apollo(null).fetchFn, clock);
    const est = await svc.companyJobsEstimate("acme.com");
    expect(est).toMatchObject({ credits: 2, available: true, usingFake: true });
    const r = await svc.companyJobs("acme.com", 2);
    expect(r.jobs.map((j) => j.title)).toEqual([
      "Warehouse Associate",
      "Forklift Operator",
      "Software Engineer",
    ]);
    expect((await svc.companyJobs("nojobs.test", 2)).jobs).toEqual([]);
    expect((await svc.companyJobs("x.nobody", 2)).organization).toBeNull();
  });
});
