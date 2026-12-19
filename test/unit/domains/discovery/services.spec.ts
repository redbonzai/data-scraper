import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import type { AuditService } from "@core/audit";
import type { LocationListsService } from "@core/config";
import type { OutboxService, TransactionRunner } from "@core/database";
import { ConfigError, ConflictError, NotFoundError, ValidationError } from "@core/error";
import type { ProjectsService } from "@domains/projects";
import { SearchProviderError, type SearchProvider } from "@domains/discovery/adapters/search-provider.port";
import type { SearchProviderRegistry } from "@domains/discovery/adapters/search-provider.registry";
import {
  SearchProfilesController,
  SearchRunsController,
} from "@domains/discovery/controllers/discovery.controller";
import type { SearchProfile } from "@domains/discovery/domain/search-profile";
import type { SearchRun } from "@domains/discovery/domain/search-run";
import type { SearchProfileRepository } from "@domains/discovery/repositories/search-profile.repository";
import type { SearchRunRepository } from "@domains/discovery/repositories/search-run.repository";
import {
  MAX_CONSECUTIVE_FAILURES,
  SearchRunExecutor,
} from "@domains/discovery/services/search-run-executor.service";
import { SearchProfilesService } from "@domains/discovery/services/search-profiles.service";
import { SearchRunsProcessor } from "@domains/discovery/services/search-runs.processor";
import { RUN_JOB, SCHEDULED_JOB, SearchRunsService } from "@domains/discovery/services/search-runs.service";
import { SearchSchedulesService } from "@domains/discovery/services/search-schedules.service";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { projectConfigSchema } from "@domains/projects/domain/project-config.schema";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const t0 = new Date("2026-12-13T12:00:00Z");
const config = projectConfigSchema.parse(
  parse(readFileSync(resolve(__dirname, "../../../../config/projects/warehousejobs.yaml"), "utf8")),
);
const tx = { run: <T>(fn: (t: unknown) => Promise<T>) => fn("TX") } as unknown as TransactionRunner;
const profile = (o: Partial<SearchProfile> = {}): SearchProfile => ({
  id: "p1",
  projectSlug: "warehousejobs",
  name: "P",
  source: "ui",
  queries: ["q1", "q2"],
  locations: ["Houston, Texas, United States"],
  locationSource: "explicit",
  segments: [],
  excludeDomains: [],
  provider: null,
  schedule: null,
  maxResultsPerQuery: 10,
  freshnessDays: 0,
  active: true,
  createdAt: t0,
  updatedAt: t0,
  ...o,
});
const run = (o: Partial<SearchRun> = {}): SearchRun => ({
  id: "r1",
  profileId: "p1",
  projectSlug: "warehousejobs",
  profileName: "P",
  status: "queued",
  trigger: "manual",
  requestedBy: null,
  queriesPlanned: 2,
  queriesExecuted: 0,
  queriesSkippedFresh: 0,
  hits: 0,
  hitsAccepted: 0,
  costUsd: 0,
  startedAt: null,
  finishedAt: null,
  error: null,
  createdAt: t0,
  ...o,
});

describe("SearchProfilesService", () => {
  let repo: MockProxy<SearchProfileRepository>;
  let projects: MockProxy<ProjectsService>;
  let outbox: MockProxy<OutboxService>;
  let audit: MockProxy<AuditService>;
  let lists: MockProxy<LocationListsService>;
  const registry = { names: () => ["serper", "serpapi", "brave"] } as unknown as SearchProviderRegistry;

  function svc(schedules = false) {
    repo = mock<SearchProfileRepository>();
    projects = mock<ProjectsService>();
    outbox = mock<OutboxService>();
    audit = mock<AuditService>();
    lists = mock<LocationListsService>();
    projects.getConfig.mockResolvedValue(config);
    lists.resolve.mockImplementation((name) => {
      if (name === "us_top_5") return ["A, X, United States", "B, Y, United States"];
      if (name === "us_top_100") return ["C, Z, United States"];
      throw new ConfigError(`Unknown location list "${name}"`, ["available: us_top_5"]);
    });
    repo.listByProject.mockResolvedValue([]);
    repo.create.mockImplementation(async (i) => profile({ ...i, id: "new" }));
    repo.update.mockImplementation(async (id, patch) => profile({ id, ...patch }));
    const providers = makeProvidersConfig((c) => (c.discovery.schedules_enabled = schedules));
    return new SearchProfilesService(repo, projects, registry, lists, providers, tx, outbox, audit, () => t0);
  }

  it("lists with schedule state, gets and requires", async () => {
    const s = svc(true);
    repo.listByProject.mockResolvedValue([
      profile({ schedule: "0 3 * * *" }),
      profile({ schedule: "0 3 * * *", active: false }),
    ]);
    const [on, off] = await s.list("warehousejobs");
    expect(on).toMatchObject({ scheduleActive: true, nextRunAt: new Date("2026-12-14T03:00:00Z") });
    expect(off).toMatchObject({ scheduleActive: false, nextRunAt: null });
    repo.findById.mockResolvedValueOnce(profile()).mockResolvedValueOnce(null);
    expect((await s.get("p1")).id).toBe("p1");
    await expect(s.require("zz")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("creates app profiles with defaults, audit and event; rejects duplicates and unknown lists", async () => {
    const s = svc();
    repo.findByName.mockResolvedValueOnce(null);
    const created = await s.create(
      "warehousejobs",
      { name: "New", queries: ["forklift jobs"], locationList: "us_top_5" },
      "me@x.io",
    );
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "ui",
        locationSource: "metro_list:us_top_5",
        maxResultsPerQuery: 10,
        freshnessDays: 7,
      }),
      "TX",
    );
    expect(created.id).toBe("new");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "search_profile.created" }),
      "TX",
    );
    expect(outbox.record).toHaveBeenCalledWith(
      "TX",
      expect.objectContaining({ name: "SearchProfileChanged" }),
    );
    repo.findByName.mockResolvedValueOnce(profile());
    await expect(s.create("warehousejobs", { name: "P", queries: ["x y"] }, "me")).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      s.create("warehousejobs", { name: "Q", queries: ["x y"], locationList: "mars" }, "me"),
    ).rejects.toBeInstanceOf(ConflictError);
    lists.resolve.mockImplementationOnce(() => {
      throw new Error("disk");
    });
    await expect(
      s.create("warehousejobs", { name: "Q", queries: ["x y"], locationList: "boom" }, "me"),
    ).rejects.toThrow("disk");
    await expect(s.create("warehousejobs", { queries: ["x y"] }, "me")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("updates app profiles; YAML profiles only accept `active`", async () => {
    const s = svc();
    repo.findById.mockResolvedValue(profile());
    repo.findByName.mockResolvedValue(null);
    await s.update(
      "p1",
      { name: "Renamed", locations: ["Dallas, Texas, United States"], maxResultsPerQuery: undefined },
      "me",
    );
    expect(repo.update).toHaveBeenLastCalledWith(
      "p1",
      expect.objectContaining({
        name: "Renamed",
        locations: ["Dallas, Texas, United States"],
        locationSource: "explicit",
      }),
      "TX",
    );
    repo.findByName.mockResolvedValueOnce(profile({ id: "other" }));
    await expect(s.update("p1", { name: "Taken" }, "me")).rejects.toBeInstanceOf(ConflictError);
    repo.findById.mockResolvedValue(profile({ source: "config" }));
    await expect(s.update("p1", { queries: ["a b"], active: true }, "me")).rejects.toThrow(/edit the file/);
    await s.update("p1", { active: false }, "me");
    expect(repo.update).toHaveBeenLastCalledWith("p1", expect.objectContaining({ active: false }), "TX");
  });

  it("mirrors YAML: creates, updates (keeping active), skips unchanged, ignores app name clashes, deactivates removed", async () => {
    const s = svc();
    await s.syncProject("warehousejobs");
    expect(repo.create).toHaveBeenCalledTimes(2);
    expect(repo.create.mock.calls.map((c) => [c[0].name, c[0].source, c[0].locations.length])).toEqual([
      ["Warehouse staffing leaders", "config", 1],
      ["Test run (5 metros)", "config", 2],
    ]);

    repo.create.mockClear();
    const nightly = profile({
      id: "n",
      name: "Warehouse staffing leaders",
      source: "config",
      active: false,
      queries: ["old"],
    });
    const testRun = profile({ id: "t", name: "Test run (5 metros)", source: "ui" });
    const removed = profile({ id: "gone", name: "Old profile", source: "config" });
    repo.listByProject.mockResolvedValue([nightly, testRun, removed]);
    await s.syncProject("warehousejobs");
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.update).toHaveBeenCalledWith(
      "n",
      expect.objectContaining({ active: false, queries: config.search_profiles[0].queries }),
      "TX",
    );
    expect(repo.update).toHaveBeenCalledWith("gone", { active: false }, "TX");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "search_profile.config_removed" }),
      "TX",
    );

    repo.update.mockClear();
    const synced = repo.create.mock.calls.length; // 0
    const same = profile({
      id: "n",
      name: "Warehouse staffing leaders",
      source: "config",
      queries: config.search_profiles[0].queries,
      locations: ["C, Z, United States"],
      locationSource: "metro_list:us_top_100",
      excludeDomains: config.search_profiles[0].exclude_domains,
      schedule: "0 3 * * *",
      maxResultsPerQuery: 30,
      freshnessDays: 7,
    });
    repo.listByProject.mockResolvedValue([same, testRun]);
    await s.syncProject("warehousejobs");
    expect(repo.update).not.toHaveBeenCalled();
    expect(synced).toBe(0);
  });

  it("skips invalid YAML profiles and missing projects; API bootstrap syncs every project", async () => {
    const s = svc();
    lists.resolve.mockImplementation(() => {
      throw new ConfigError("Unknown location list");
    });
    await s.syncProject("warehousejobs");
    expect(repo.create).not.toHaveBeenCalled();
    projects.getConfig.mockRejectedValueOnce(new NotFoundError("Project", "x"));
    await s.syncProject("x");
    projects.list.mockResolvedValue([{ slug: "warehousejobs" } as never]);
    const spy = jest.spyOn(s, "syncProject").mockResolvedValue();
    await s.onApplicationBootstrap();
    expect(spy).toHaveBeenCalledWith("warehousejobs");
    process.env.PROCESS_ROLE = "worker";
    spy.mockClear();
    await s.onApplicationBootstrap();
    expect(spy).not.toHaveBeenCalled();
    delete process.env.PROCESS_ROLE;
  });
});

describe("SearchRunsService", () => {
  let runs: MockProxy<SearchRunRepository>;
  let profiles: MockProxy<SearchProfilesService>;
  let queue: MockProxy<Queue>;
  let audit: MockProxy<AuditService>;

  function svc(cap = 2000) {
    runs = mock<SearchRunRepository>();
    profiles = mock<SearchProfilesService>();
    queue = mock<Queue>();
    audit = mock<AuditService>();
    const providers = makeProvidersConfig((c) => (c.discovery.max_queries_per_run = cap));
    return new SearchRunsService(runs, profiles, providers, tx, audit, queue);
  }

  it("plans, audits and queues a run with the run id as job id", async () => {
    const s = svc();
    profiles.require.mockResolvedValue(profile({ maxResultsPerQuery: 30 }));
    runs.findActiveForProfile.mockResolvedValue(null);
    runs.create.mockResolvedValue(run());
    expect(await s.start("p1", "manual", "me")).toMatchObject({ id: "r1" });
    expect(runs.create).toHaveBeenCalledWith(
      expect.objectContaining({ plan: [expect.anything(), expect.anything()] }),
      "TX",
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ after: expect.objectContaining({ maxCreditsEstimate: 4 }) }),
      "TX",
    );
    expect(queue.add).toHaveBeenCalledWith(
      RUN_JOB,
      { runId: "r1" },
      expect.objectContaining({ jobId: "r1", attempts: 3 }),
    );
  });

  it("refuses inactive profiles, oversized plans and concurrent runs (scheduled ones are skipped)", async () => {
    const s = svc(1);
    profiles.require.mockResolvedValue(profile({ active: false }));
    await expect(s.start("p1", "manual", "me")).rejects.toBeInstanceOf(ConflictError);
    expect(await s.start("p1", "schedule", null)).toBeNull();
    profiles.require.mockResolvedValue(profile());
    await expect(s.start("p1", "manual", "me")).rejects.toBeInstanceOf(ValidationError);
    const s2 = svc();
    profiles.require.mockResolvedValue(profile());
    runs.findActiveForProfile.mockResolvedValue(run({ id: "busy" }));
    await expect(s2.start("p1", "manual", "me")).rejects.toMatchObject({ details: { runId: "busy" } });
    expect(await s2.start("p1", "schedule", null)).toBeNull();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("reads runs and hits; recovers unfinished runs", async () => {
    const s = svc();
    runs.findById.mockResolvedValueOnce(run()).mockResolvedValueOnce(null).mockResolvedValueOnce(run());
    expect((await s.get("r1")).id).toBe("r1");
    await expect(s.get("x")).rejects.toBeInstanceOf(NotFoundError);
    runs.listHits.mockResolvedValue({ rows: [], total: 0 });
    expect((await s.hits("r1", "accepted", 2, 10)).meta).toMatchObject({ page: 2, pageSize: 10 });
    runs.list.mockResolvedValue({ rows: [run()], total: 1 });
    expect((await s.list({ status: "completed" })).data).toHaveLength(1);
    runs.listUnfinishedIds.mockResolvedValueOnce(["a", "b"]).mockResolvedValueOnce([]);
    expect(await s.recoverUnfinished()).toBe(2);
    expect(await s.recoverUnfinished()).toBe(0);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });
});

describe("SearchRunExecutor", () => {
  let runs: MockProxy<SearchRunRepository>;
  let profiles: MockProxy<SearchProfileRepository>;
  let projects: MockProxy<ProjectsService>;
  let outbox: MockProxy<OutboxService>;
  let registry: { chain: jest.Mock; settings: jest.Mock };
  let clock: number;
  const slept: number[] = [];

  const provider = (name: string, impl: SearchProvider["search"]): SearchProvider => ({
    name,
    search: jest.fn(impl),
  });
  const ok =
    (url = "https://acme-warehouse.com/") =>
    async () => ({
      results: [{ rank: 1, url, title: "Warehouse forklift jobs", snippet: null }],
      credits: 2,
    });

  function exec(chain: SearchProvider[], o: { profile?: Partial<SearchProfile>; budget?: number } = {}) {
    runs = mock<SearchRunRepository>();
    profiles = mock<SearchProfileRepository>();
    projects = mock<ProjectsService>();
    outbox = mock<OutboxService>();
    clock = t0.getTime();
    slept.length = 0;
    registry = {
      chain: jest.fn(() => chain),
      settings: jest.fn((name: string) => ({
        name,
        costPerCreditUsd: 0.001,
        monthlyBudgetUsd: o.budget ?? 50,
        minIntervalMs: 200,
      })),
    };
    runs.findById.mockResolvedValue(run());
    profiles.findById.mockResolvedValue(profile(o.profile));
    projects.getConfig.mockResolvedValue(config);
    runs.acceptedDomains.mockResolvedValue([]);
    runs.spentSince.mockResolvedValue(0);
    runs.pendingExecutions.mockResolvedValue([
      { id: "e1", runId: "r1", query: "q1", location: "Houston, Texas, United States" },
      { id: "e2", runId: "r1", query: "q2", location: null },
    ]);
    return new SearchRunExecutor(
      runs,
      profiles,
      registry as unknown as SearchProviderRegistry,
      projects,
      makeProvidersConfig(),
      tx,
      outbox,
      () => new Date(clock),
      async (ms) => {
        slept.push(ms);
        clock += ms;
      },
    );
  }

  it("publishes job-board results so their jobs are read too (Decision 0018)", async () => {
    await exec([provider("serper", ok("https://www.indeed.com/viewjob?jk=abc"))]).execute("r1");
    const hit = runs.recordExecution.mock.calls[0][0].hits[0];
    expect(hit).toMatchObject({ decision: "listing", domain: "indeed.com" });
    expect(outbox.record.mock.calls[0].slice(1)).toEqual([
      expect.objectContaining({
        name: "JobListingFound",
        payload: {
          hitId: hit.id,
          runId: "r1",
          projectSlug: "warehousejobs",
          url: "https://www.indeed.com/viewjob?jk=abc",
          domain: "indeed.com",
        },
      }),
    ]);
  });

  it("executes pending searches, saves triaged hits with cost and emits accepted-hit events", async () => {
    const p = provider("serper", ok());
    await exec([p]).execute("r1");
    expect(runs.markRunning).toHaveBeenCalled();
    expect(runs.recordExecution).toHaveBeenCalledTimes(2);
    const first = runs.recordExecution.mock.calls[0][0];
    expect(first).toMatchObject({ provider: "serper", credits: 2, costUsd: 0.002, results: 1 });
    expect(first.hits[0]).toMatchObject({ decision: "accepted", domain: "acme-warehouse.com" });
    expect(runs.recordExecution.mock.calls[1][0].hits[0].decision).toBe("duplicate");
    expect(outbox.record).toHaveBeenCalledTimes(2);
    expect((outbox.record.mock.calls[0].slice(1) as unknown[]).length).toBe(1);
    expect(p.search).toHaveBeenCalledWith(expect.objectContaining({ query: "q1", num: 10, country: "US" }));
    expect(slept).toEqual([200]); // second call throttled by max_qps
    expect(runs.finish).toHaveBeenCalledWith("r1", "completed", expect.any(Date), null);
  });

  it("skips fresh searches", async () => {
    const e = exec([provider("serper", ok())], { profile: { freshnessDays: 7 } });
    runs.lastExecutedAt
      .mockResolvedValueOnce(new Date(t0.getTime() - 86_400_000))
      .mockResolvedValueOnce(new Date(t0.getTime() - 8 * 86_400_000));
    await e.execute("r1");
    expect(runs.skipExecution).toHaveBeenCalledWith("e1", "r1");
    expect(runs.recordExecution).toHaveBeenCalledTimes(1);
  });

  it("falls back to the next provider after a retry, and on auth errors immediately", async () => {
    const flaky = provider("serper", async () => {
      throw new SearchProviderError("serper", "HTTP 503", true, 503);
    });
    const brave = provider("brave", ok());
    await exec([flaky, brave]).execute("r1");
    expect(flaky.search).toHaveBeenCalledTimes(4); // 2 tries × 2 searches
    expect(slept).toContain(2000);
    expect(runs.recordExecution.mock.calls[0][0].provider).toBe("brave");

    const badKey = provider("serper", async () => {
      throw new SearchProviderError("serper", "rejected the API key", false, 401);
    });
    await exec([badKey, provider("brave", ok())]).execute("r1");
    expect(badKey.search).toHaveBeenCalledTimes(2);
  });

  it("stops at the monthly budget", async () => {
    const e = exec([provider("serper", ok())], { budget: 0.0005 });
    await e.execute("r1");
    expect(runs.finish).toHaveBeenCalledWith(
      "r1",
      "stopped_budget",
      expect.any(Date),
      expect.stringContaining("serper"),
    );
    expect(runs.recordExecution).not.toHaveBeenCalled();
  });

  it("records failed searches and gives up after repeated failures", async () => {
    const down = provider("serper", async () => {
      throw new SearchProviderError("serper", "HTTP 500", false, 500);
    });
    const e = exec([down]);
    runs.pendingExecutions.mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, runId: "r1", query: `q${i}`, location: null })),
    );
    await e.execute("r1");
    expect(runs.failExecution).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES);
    expect(runs.finish).toHaveBeenCalledWith(
      "r1",
      "failed",
      expect.any(Date),
      "Stopped after repeated search failures: serper: HTTP 500",
    );

    let n = 0;
    const sometimes = provider("serper", async (req) => {
      if (++n === 1) throw new SearchProviderError("serper", "HTTP 500", false, 500);
      return ok()();
      void req;
    });
    await exec([sometimes]).execute("r1");
    expect(runs.finish).toHaveBeenCalledWith("r1", "completed", expect.any(Date), "1 search(es) failed");
  });

  it("rethrows unexpected errors so the job retries", async () => {
    await expect(
      exec([provider("serper", async () => Promise.reject(new Error("db down")))]).execute("r1"),
    ).rejects.toThrow("db down");
  });

  it("finishes early when there is nothing usable", async () => {
    let e = exec([]);
    await e.execute("r1");
    expect(runs.finish).toHaveBeenCalledWith(
      "r1",
      "failed",
      expect.any(Date),
      expect.stringContaining("SERPER_API_KEY"),
    );
    e = exec([]);
    runs.findById.mockResolvedValue(run({ status: "completed" }));
    await e.execute("r1");
    runs.findById.mockResolvedValue(null);
    await e.execute("r1");
    expect(runs.markRunning).not.toHaveBeenCalled();
    e = exec([]);
    profiles.findById.mockResolvedValue(null);
    await e.execute("r1");
    expect(runs.finish).toHaveBeenCalledWith(
      "r1",
      "failed",
      expect.any(Date),
      "The search profile no longer exists",
    );
    e = exec([]);
    projects.getConfig.mockRejectedValue(new NotFoundError("Project"));
    await e.execute("r1");
    expect(runs.finish).toHaveBeenCalledWith(
      "r1",
      "failed",
      expect.any(Date),
      "Project warehousejobs is not loaded",
    );
  });
});

describe("worker pieces and controllers", () => {
  it("processor runs and schedules", async () => {
    const executor = mock<SearchRunExecutor>();
    const runs = mock<SearchRunsService>();
    const p = new SearchRunsProcessor(executor, runs);
    await p.process({ name: RUN_JOB, data: { runId: "r1" } } as never);
    expect(executor.execute).toHaveBeenCalledWith("r1");
    runs.start.mockResolvedValueOnce(null).mockResolvedValueOnce(run());
    await p.process({ name: SCHEDULED_JOB, data: { profileId: "p1" } } as never);
    await p.process({ name: SCHEDULED_JOB, data: { profileId: "p1" } } as never);
    expect(runs.start).toHaveBeenCalledWith("p1", "schedule", null);
    await p.process({ name: "other", data: {} } as never);
  });

  it("schedules sync with the master switch and follows events", async () => {
    const repo = mock<SearchProfileRepository>();
    const profiles = mock<SearchProfilesService>();
    const runs = mock<SearchRunsService>();
    const queue = mock<Queue>();
    const make = (on: boolean) =>
      new SearchSchedulesService(
        repo,
        profiles,
        runs,
        makeProvidersConfig((c) => (c.discovery.schedules_enabled = on)),
        queue,
      );
    repo.listAll.mockResolvedValue([profile({ id: "a", schedule: "0 3 * * *" }), profile({ id: "b" })]);
    queue.getJobSchedulers.mockResolvedValue([{ key: "profile-old" }, { key: "profile-a" }, {}] as never);
    await make(true).onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith("profile-old");
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      "profile-a",
      { pattern: "0 3 * * *", tz: "UTC" },
      expect.objectContaining({ name: SCHEDULED_JOB, data: { profileId: "a" } }),
    );
    expect(queue.removeJobScheduler).toHaveBeenCalledWith("profile-b");
    expect(runs.recoverUnfinished).toHaveBeenCalled();

    queue.upsertJobScheduler.mockClear();
    await make(false).syncAll();
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();

    const s = make(true);
    repo.findById
      .mockResolvedValueOnce(profile({ id: "a", schedule: "0 * * * *" }))
      .mockResolvedValueOnce(null);
    await s.onProfileChanged({ payload: { profileId: "a" } } as never);
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      "profile-a",
      { pattern: "0 * * * *", tz: "UTC" },
      expect.anything(),
    );
    await s.onProfileChanged({ payload: { profileId: "z" } } as never);
    expect(queue.removeJobScheduler).toHaveBeenCalledWith("profile-z");
    await s.onProjectConfigChanged({ payload: { slug: "warehousejobs" } } as never);
    expect(profiles.syncProject).toHaveBeenCalledWith("warehousejobs");
  });

  it("controllers delegate", async () => {
    const profiles = mock<SearchProfilesService>();
    const runs = mock<SearchRunsService>();
    const admin = { id: "u", email: "me@x.io", superAdmin: false, sessionId: "s", sessionExpiresAt: t0 };
    const pc = new SearchProfilesController(profiles, runs);
    await pc.list("wj");
    await pc.create("wj", { name: "n", queries: ["q"] }, admin);
    await pc.get("id");
    await pc.update("id", { active: false }, admin);
    runs.start.mockResolvedValue(run());
    expect(await pc.run("id", admin)).toMatchObject({ id: "r1" });
    expect(profiles.create).toHaveBeenCalledWith("wj", { name: "n", queries: ["q"] }, "me@x.io");
    expect(runs.start).toHaveBeenCalledWith("id", "manual", "me@x.io");
    const rc = new SearchRunsController(runs);
    await rc.list({ projectSlug: "wj", profileId: "p", status: "running", page: 2 });
    await rc.list({});
    expect(runs.list).toHaveBeenNthCalledWith(
      1,
      { projectSlug: "wj", profileId: "p", status: "running" },
      2,
      undefined,
    );
    expect(runs.list).toHaveBeenNthCalledWith(2, {}, undefined, undefined);
    await rc.get("r1");
    await rc.hits("r1", { decision: "accepted" });
    expect(runs.hits).toHaveBeenCalledWith("r1", "accepted", undefined, undefined);
  });
});
