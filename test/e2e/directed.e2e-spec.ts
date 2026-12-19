import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { ProvidersConfigService } from "@core/config/providers-config.service";
import { OutboxService, PrismaService, TransactionRunner } from "@core/database";
import { PoliteFetchService } from "@core/fetch";
import type { JobPostingFoundPayload } from "@domains/discovery";
import { JobPostingsService } from "@domains/jobs";
import { ProjectsService } from "@domains/projects";
import { JobSourceRegistry } from "../../src/domains/discovery/adapters/job-source.registry";
import { JobSourceDetector } from "../../src/domains/discovery/services/job-source-detector.service";
import {
  DIRECTED_RUN_REPOSITORY,
  TARGET_SOURCE_REPOSITORY,
} from "../../src/domains/discovery/discovery.tokens";
import type { TargetSource } from "../../src/domains/discovery/domain/target-source";
import { DirectedRunExecutor } from "../../src/domains/discovery/services/directed-run-executor.service";
import { SourceSurveyService } from "../../src/domains/discovery/services/source-survey.service";
import { TargetSourcesService } from "../../src/domains/discovery/services/target-sources.service";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Directed searches and job postings (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let owner: string;
  let now = new Date("2026-12-15T18:00:00Z");
  const get = <T>(t: unknown) => app.get<T>(t as never, { strict: false });
  const call = (method: "get" | "post" | "patch" | "put", path: string, cookie = admin) =>
    request(app.getHttpServer())[method](`/api/v1${path}`).set("Cookie", cookie).set(CSRF);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    (get<JobPostingsService>(JobPostingsService) as unknown as { now: () => Date }).now = () => now;
  });
  beforeEach(async () => {
    now = new Date("2026-12-15T18:00:00Z");
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
    owner = await signInAs(app, "owner@example.org");
  });
  afterAll(async () => app.close());

  const sources = async (): Promise<TargetSource[]> =>
    (await call("get", "/projects/warehousejobs/target-sources").expect(200)).body;
  const named = async (n: string) => (await sources()).find((s) => s.name === n)!;
  /** What the worker does: check the source, then run it and handle its events. */
  const check = async (id: string) => {
    const svc = get<TargetSourcesService>(TargetSourcesService);
    const survey = new SourceSurveyService(
      get(JobSourceRegistry),
      get(PoliteFetchService),
      new JobSourceDetector(get(PoliteFetchService)),
      get(ProjectsService),
    );
    await svc.applySurvey(id, await survey.survey(await svc.require(id)));
  };
  const execute = async (runId: string) => {
    await new DirectedRunExecutor(
      get(DIRECTED_RUN_REPOSITORY),
      get(TARGET_SOURCE_REPOSITORY),
      get(JobSourceRegistry),
      get(ProjectsService),
      get(ProvidersConfigService),
      get(TransactionRunner),
      get(OutboxService),
      () => now,
    ).execute(runId);
    const events = await prisma.outboxEvent.findMany({
      where: { name: "JobPostingFound" },
      orderBy: { id: "asc" },
    });
    for (const e of events)
      await get<JobPostingsService>(JobPostingsService).saveFound(
        e.payload as unknown as JobPostingFoundPayload,
      );
    return events.length;
  };
  const search = async (name: string) => {
    const s = await named(name);
    await check(s.id);
    const run = (await call("post", `/target-sources/${s.id}/runs`).expect(202)).body as { id: string };
    await execute(run.id);
    return { s, run };
  };
  const list = async (q = "") =>
    (await call("get", `/job-postings?projectSlug=warehousejobs${q}`).expect(200)).body as {
      data: Record<string, unknown>[];
      meta: { total: number };
    };

  it("mirrors the YAML sources and never runs one whose terms prohibit it until a super admin clears it", async () => {
    const all = await sources();
    expect(all).toHaveLength(9);
    const target = all.find((s) => s.name === "Target")!;
    expect(target).toMatchObject({ origin: "config", termsStatus: "restricted", support: "pending" });
    await check(target.id);
    const refused = await call("post", `/target-sources/${target.id}/runs`).expect(409);
    expect(refused.body.error.message).toContain("prohibit");

    await call("put", `/target-sources/${target.id}/terms`)
      .send({ status: "allowed", note: "ok" })
      .expect(403);
    await call("put", `/target-sources/${target.id}/terms`, owner).send({ status: "allowed" }).expect(422);
    const cleared = await call("put", `/target-sources/${target.id}/terms`, owner)
      .send({ status: "allowed", note: "Written permission 2026-12-20" })
      .expect(200);
    expect(cleared.body).toMatchObject({
      termsStatus: "allowed",
      termsBy: "owner@example.org",
      support: "pending",
    });
    await get<TargetSourcesService>(TargetSourcesService).syncProject("warehousejobs");
    expect((await named("Target")).termsStatus).toBe("allowed");
    await check(target.id);
    await call("post", `/target-sources/${target.id}/runs`).expect(202);
    await call("post", `/target-sources/${target.id}/runs`).expect(409);
  });

  it("adds, edits and validates app sources; YAML sources only toggle", async () => {
    const created = await call("post", "/projects/warehousejobs/target-sources")
      .send({ name: "Acme", url: "careers.acme.com", companyDomain: "www.acme.com", locations: ["TX"] })
      .expect(201);
    expect(created.body).toMatchObject({
      origin: "ui",
      url: "https://careers.acme.com/",
      companyDomain: "acme.com",
      termsStatus: "unreviewed",
    });
    await call("post", "/projects/warehousejobs/target-sources")
      .send({ name: "Acme", url: "careers.acme.com" })
      .expect(409);
    await call("post", "/projects/warehousejobs/target-sources")
      .send({ name: "X", url: "http://localhost" })
      .expect(422);
    await call("post", "/projects/nope/target-sources").send({ name: "X", url: "x.com" }).expect(404);
    await call("patch", `/target-sources/${created.body.id}`)
      .send({ keywords: ["picker"] })
      .expect(200);
    await call("post", `/target-sources/${created.body.id}/check`).expect(202);
    expect((await call("get", `/target-sources/${created.body.id}`).expect(200)).body.keywords).toEqual([
      "picker",
    ]);
    const dhl = await named("DHL");
    await call("patch", `/target-sources/${dhl.id}`).send({ url: "x.com" }).expect(409);
    await call("patch", `/target-sources/${dhl.id}`).send({ active: false }).expect(200);
  });

  it("lists today's and the last 7 days' warehouse jobs with their contact, and drops them as they age", async () => {
    const { s, run } = await search("DHL");
    const runs = (await call("get", `/directed-runs?projectSlug=warehousejobs&sourceId=${s.id}`).expect(200))
      .body;
    expect(runs.data[0]).toMatchObject({
      id: run.id,
      status: "completed",
      found: 6,
      fresh: 2,
      undated: 1,
      stale: 1,
      notRelevant: 2,
    });

    const fresh = await list();
    // The undated one counts as fresh for a week from when it was first seen (owner, 2026-12-18).
    expect(fresh.data.map((j) => [j.title, j.postedOn])).toEqual([
      ["Warehouse Associate", "2026-12-15"],
      ["Forklift Operator - Warehouse", "2026-12-09"],
      ["Warehouse Picker", null],
    ]);
    expect(fresh.data[0]).toMatchObject({
      companyName: "DHL",
      companyDomain: "dhl.com",
      contactName: "Dana Reyes",
      contactPhone: "+17135550142",
      freshness: "fresh",
      companyId: null,
    });
    expect(fresh.data[2]).toMatchObject({
      postedOn: null,
      sourceUpdatedOn: "2026-12-15",
      freshness: "fresh",
    });
    expect((await list("&freshness=undated")).meta.total).toBe(0);
    for (const [q, n] of [
      ["&freshness=all", 3],
      ["&hasContact=true", 1],
      ["&hasContact=false", 2],
      ["&location=dallas", 1],
      ["&location=TX", 3],
      ["&company=dhl", 3],
      ["&q=forklift", 1],
      [`&sourceId=${s.id}`, 3],
      ["&freshness=stale", 0],
    ] as const)
      expect([q, (await list(q)).meta.total]).toEqual([q, n]);

    now = new Date("2026-12-16T18:00:00Z");
    // Forklift (Dec 9) has aged out; the undated one is still within a week of being first seen.
    expect((await list()).meta.total).toBe(2);
    expect((await list("&freshness=stale")).meta.total).toBe(1);
    expect(
      (await call("get", `/job-postings/${fresh.data[1].id as string}`).expect(200)).body.freshness,
    ).toBe("stale");
    await call("get", "/job-postings").expect(422);
    await call("get", "/job-postings/00000000-0000-4000-8000-000000000000").expect(404);
  });

  it("reads nothing twice, and one posting under two ids stays one row", async () => {
    const { s } = await search("DHL");
    const again = (await call("post", `/target-sources/${s.id}/runs`).expect(202)).body as { id: string };
    expect(await execute(again.id)).toBe(3); // no new events
    expect(await prisma.directedRun.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({
      found: 0,
      unchanged: 6,
    });
    expect(await prisma.jobPosting.count()).toBe(3);
    const e = (await prisma.outboxEvent.findFirstOrThrow({ where: { name: "JobPostingFound" } }))
      .payload as unknown as JobPostingFoundPayload;
    const jobs = get<JobPostingsService>(JobPostingsService);
    await Promise.all([
      jobs.saveFound(e),
      jobs.saveFound({ ...e, externalId: "renumbered" }),
      jobs.saveFound(e),
    ]);
    expect(await prisma.jobPosting.count()).toBe(3);
  });

  it("removes suppressed contacts from postings", async () => {
    await search("DHL");
    const jobs = get<JobPostingsService>(JobPostingsService);
    expect(await jobs.applySuppression("email", "dana.reyes@dhl.test")).toBe(1);
    expect((await list()).data[0]).toMatchObject({
      contactEmail: null,
      contactPhone: "+17135550142",
      contactName: "Dana Reyes",
    });
    expect(await jobs.applySuppression("phone", "+17135550142")).toBe(1);
    expect((await list()).data[0]).toMatchObject({ contactPhone: null, contactName: null });
    expect(await jobs.applySuppression("domain", "dhl.com")).toBe(0);
  });
});
