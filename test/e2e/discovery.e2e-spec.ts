import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { ProvidersConfigService } from "@core/config/providers-config.service";
import { OutboxService, PrismaService, TransactionRunner } from "@core/database";
import { ProjectsService } from "@domains/projects";
import { FakeSearchAdapter } from "../../src/domains/discovery/adapters/fake-search.adapter";
import { SearchProviderRegistry } from "../../src/domains/discovery/adapters/search-provider.registry";
import {
  SEARCH_PROFILE_REPOSITORY,
  SEARCH_RUN_REPOSITORY,
} from "../../src/domains/discovery/discovery.tokens";
import { SearchRunExecutor } from "../../src/domains/discovery/services/search-run-executor.service";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

type Profile = {
  id: string;
  name: string;
  source: string;
  locations: string[];
  scheduleActive: boolean;
  active: boolean;
};

describe("Discovery: search profiles, runs and hits (e2e)", () => {
  let app: NestExpressApplication;
  let admin: string;
  let prisma: PrismaService;
  let executor: SearchRunExecutor;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    const get = <T>(t: unknown) => app.get<T>(t as never, { strict: false });
    executor = new SearchRunExecutor(
      get(SEARCH_RUN_REPOSITORY),
      get(SEARCH_PROFILE_REPOSITORY),
      get(SearchProviderRegistry),
      get(ProjectsService),
      get(ProvidersConfigService),
      get(TransactionRunner),
      get(OutboxService),
      () => new Date(),
      async () => undefined,
    );
  });
  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => {
    await app.close();
  });

  const profiles = async (): Promise<Profile[]> =>
    (await http().get("/api/v1/projects/warehousejobs/search-profiles").set("Cookie", admin).expect(200))
      .body;
  const testProfile = async () => (await profiles()).find((p) => p.name === "Test run (5 metros)")!;

  it("mirrors the YAML profiles, with metro lists expanded and schedules off by default", async () => {
    const list = await profiles();
    expect(list.map((p) => [p.name, p.source, p.locations.length])).toEqual([
      ["Test run (5 metros)", "config", 5],
      ["Warehouse staffing leaders", "config", 100],
    ]);
    const nightly = list.find((p) => p.name === "Warehouse staffing leaders")!;
    expect(nightly).toMatchObject({ schedule: "0 3 * * *", scheduleActive: false, nextRunAt: null });
    expect((await testProfile()).locations[0]).toBe("New York, New York, United States");
  });

  it("only lets the app toggle `active` on YAML profiles", async () => {
    const p = await testProfile();
    const res = await http()
      .patch(`/api/v1/search-profiles/${p.id}`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ queries: ["other"] })
      .expect(409);
    expect(res.body.error.message).toContain("config/projects/warehousejobs.yaml");
    await http()
      .patch(`/api/v1/search-profiles/${p.id}`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ active: false })
      .expect(200);
    await http().post(`/api/v1/search-profiles/${p.id}/runs`).set("Cookie", admin).set(CSRF).expect(409);
  });

  it("creates app profiles from a location list and rejects invalid ones", async () => {
    const created = await http()
      .post("/api/v1/projects/warehousejobs/search-profiles")
      .set("Cookie", admin)
      .set(CSRF)
      .send({
        name: "  Houston forklift ",
        queries: ["forklift operator jobs", "forklift operator jobs", " 3PL warehouse  hiring "],
        locationList: "us_top_5",
        excludeDomains: ["https://www.Example.com/path"],
        segments: ["smb_employer"],
        maxResultsPerQuery: 10,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      name: "Houston forklift",
      source: "ui",
      queries: ["forklift operator jobs", "3PL warehouse hiring"],
      locationSource: "metro_list:us_top_5",
      excludeDomains: ["example.com"],
      freshnessDays: 7,
    });
    expect(created.body.locations).toHaveLength(5);
    await http()
      .post("/api/v1/projects/warehousejobs/search-profiles")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ name: "Houston forklift", queries: ["x y"] })
      .expect(409);
    const bad = await http()
      .post("/api/v1/projects/warehousejobs/search-profiles")
      .set("Cookie", admin)
      .set(CSRF)
      .send({
        name: "Bad",
        queries: ["ok query"],
        schedule: "every day",
        segments: ["nope"],
        provider: "bing",
      })
      .expect(422);
    expect(bad.body.error.details.issues.join("\n")).toMatch(
      /schedule[\s\S]*segments[\s\S]*provider|segments[\s\S]*provider[\s\S]*schedule/,
    );
    await http()
      .post("/api/v1/projects/warehousejobs/search-profiles")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ name: "Missing list", queries: ["ok query"], locationList: "mars" })
      .expect(409);
    await http().get("/api/v1/projects/nope/search-profiles").set("Cookie", admin).expect(404);
    const lists = await http().get("/api/v1/config/location-lists").set("Cookie", admin).expect(200);
    expect(lists.body).toEqual([
      { name: "us_top_100", count: 100 },
      { name: "us_top_5", count: 5 },
    ]);
  });

  it("runs the 5-metro profile: 30 searches, triaged hits, accepted-hit events, one run at a time", async () => {
    const p = await testProfile();
    const started = await http()
      .post(`/api/v1/search-profiles/${p.id}/runs`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(202);
    expect(started.body).toMatchObject({
      status: "queued",
      queriesPlanned: 30,
      trigger: "manual",
      requestedBy: "ops@warehousejobs.com",
    });
    const again = await http()
      .post(`/api/v1/search-profiles/${p.id}/runs`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(409);
    expect(again.body.error.details.runId).toBe(started.body.id);

    await executor.execute(started.body.id);
    const run = (await http().get(`/api/v1/search-runs/${started.body.id}`).set("Cookie", admin).expect(200))
      .body;
    expect(run).toMatchObject({
      status: "completed",
      queriesExecuted: 30,
      queriesSkippedFresh: 0,
      error: null,
      costUsd: 0,
    });
    // Per city: distribution + staffing accepted once; DHL (watchlist) accepted once for "logistics" queries.
    expect(run.hitsAccepted).toBe(5 * 2 + 1);

    const byDecision = async (d: string) =>
      (
        await http()
          .get(`/api/v1/search-runs/${run.id}/hits?decision=${d}&pageSize=100`)
          .set("Cookie", admin)
          .expect(200)
      ).body;
    const accepted = await byDecision("accepted");
    expect(accepted.data.map((h: { domain: string }) => h.domain).sort()).toContain("dhl.com");
    expect(accepted.data.find((h: { domain: string }) => h.domain === "dhl.com").reasons).toContain(
      "enterprise watchlist",
    );
    expect((await byDecision("excluded")).meta.total).toBe(30); // indeed.com is excluded by the profile
    expect((await byDecision("listing")).meta.total).toBe(30); // yelp.com is a directory
    const below = await byDecision("below_threshold");
    expect(below.data[0].reasons).toContain("-real estate");
    expect((await byDecision("duplicate")).meta.total).toBeGreaterThan(0);

    const events = await prisma.outboxEvent.count({ where: { name: "SearchHitAccepted" } });
    expect(events).toBe(run.hitsAccepted);
    const listed = await http()
      .get("/api/v1/search-runs?projectSlug=warehousejobs&status=completed")
      .set("Cookie", admin)
      .expect(200);
    expect(listed.body.meta.total).toBe(1);
    await http().get(`/api/v1/search-runs?profileId=${p.id}`).set("Cookie", admin).expect(200);
    await http()
      .get("/api/v1/search-runs/00000000-0000-4000-8000-000000000000")
      .set("Cookie", admin)
      .expect(404);
  });

  it("skips searches done within the freshness window", async () => {
    const p = await testProfile();
    const first = await http()
      .post(`/api/v1/search-profiles/${p.id}/runs`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(202);
    await executor.execute(first.body.id);
    const fresh = await http()
      .post("/api/v1/projects/warehousejobs/search-profiles")
      .set("Cookie", admin)
      .set(CSRF)
      .send({
        name: "Fresh check",
        queries: ["forklift operator jobs"],
        locationList: "us_top_5",
        freshnessDays: 7,
      })
      .expect(201);
    const second = await http()
      .post(`/api/v1/search-profiles/${fresh.body.id}/runs`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(202);
    await executor.execute(second.body.id);
    const run = (await http().get(`/api/v1/search-runs/${second.body.id}`).set("Cookie", admin)).body;
    expect(run).toMatchObject({ status: "completed", queriesExecuted: 0, queriesSkippedFresh: 5, hits: 0 });
  });

  it("resumes after a crash without repeating finished searches or duplicating hits", async () => {
    const p = await testProfile();
    const started = await http()
      .post(`/api/v1/search-profiles/${p.id}/runs`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(202);
    const real = FakeSearchAdapter.prototype.search;
    let calls = 0;
    const spy = jest.spyOn(FakeSearchAdapter.prototype, "search").mockImplementation(function (
      this: FakeSearchAdapter,
      req,
    ) {
      calls++;
      if (calls === 8) throw new Error("worker killed");
      return real.call(this, req);
    });
    await expect(executor.execute(started.body.id)).rejects.toThrow("worker killed");
    const mid = (await http().get(`/api/v1/search-runs/${started.body.id}`).set("Cookie", admin)).body;
    expect(mid).toMatchObject({ status: "running", queriesExecuted: 7 });

    await executor.execute(started.body.id); // the job is retried / re-queued after restart
    const done = (await http().get(`/api/v1/search-runs/${started.body.id}`).set("Cookie", admin)).body;
    expect(done).toMatchObject({ status: "completed", queriesExecuted: 30 });
    expect(spy).toHaveBeenCalledTimes(31); // 30 searches + the one interrupted
    const execs = await prisma.searchExecution.groupBy({
      by: ["status"],
      where: { runId: done.id },
      _count: true,
    });
    expect(execs).toEqual([{ status: "done", _count: 30 }]);
    expect(await prisma.searchHit.count({ where: { runId: done.id } })).toBe(done.hits);
    expect(done.hitsAccepted).toBe(11);
  });
});
