import type { ConfigService } from "@nestjs/config";
import { mock, type MockProxy } from "jest-mock-extended";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import type { AuditService } from "@core/audit";
import type { OutboxService, TransactionRunner } from "@core/database";
import { ConfigError, NotFoundError } from "@core/error";
import { ProjectsController } from "@domains/projects/controllers/projects.controller";
import { configDiff } from "@domains/projects/domain/config-diff";
import { projectConfigSchema, type ProjectConfig } from "@domains/projects/domain/project-config.schema";
import { toProjectView, type Project } from "@domains/projects/domain/project";
import { projectConfigChanged } from "@domains/projects/events/project-config-changed.event";
import { toProject } from "@domains/projects/infrastructure/project.mapper";
import { ProjectRepository } from "@domains/projects/repositories/project.repository";
import { ProjectConfigLoaderService } from "@domains/projects/services/project-config-loader.service";
import { ProjectsService } from "@domains/projects/services/projects.service";

const YAML = readFileSync(resolve(__dirname, "../../../../config/projects/warehousejobs.yaml"), "utf8");
const parsed = (): ProjectConfig => projectConfigSchema.parse(parse(YAML));
const project = (o: Partial<Project> = {}): Project => ({
  id: "p1",
  slug: "warehousejobs",
  name: "WarehouseJobs.com",
  connector: "warehousejobs",
  enabled: true,
  configVersion: 1,
  configHash: "h1",
  config: parsed(),
  loadedAt: new Date(0),
  ...o,
});

describe("project config schema", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form YAML mutated per test
  const raw = () => parse(YAML) as Record<string, any>;
  const issues = (v: unknown) => {
    const r = projectConfigSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => i.message);
  };

  it("accepts the committed warehousejobs.yaml with defaults", () => {
    const c = parsed();
    expect(c.pipelines[0]).toMatchObject({ card_type: "company", won_stage: "Won" });
    expect(c.search_profiles[0]?.freshness_days).toBe(7);
  });

  it("enforces pipeline, region and field rules", () => {
    const a = raw();
    a.pipelines[0].won_stage = "Closed";
    a.pipelines[0].stages.push("Lost");
    a.pipelines[0].custom_fields.push(
      { key: "est_monthly_hires", type: "number" },
      { key: "tier", type: "select" },
    );
    a.regions.find((r: { code: string }) => r.code === "EU").personal_data = "full";
    a.regions.push({ code: "US", enabled: true, personal_data: "full" });
    const msgs = issues(a).join("\n");
    expect(msgs).toMatch(/won_stage must be one of stages/);
    expect(msgs).toMatch(/stage names must be unique/);
    expect(msgs).toMatch(/custom field keys must be unique/);
    expect(msgs).toMatch(/need options/);
    expect(msgs).toMatch(/Decision 0006/);
    expect(msgs).toMatch(/region codes must be unique/);
    const b = raw();
    b.pipelines[0].lost_stage = "Gone";
    expect(issues(b).join()).toMatch(/lost_stage/);
  });
});

describe("projects domain helpers", () => {
  it("diffs versions and builds views, mappers and events", () => {
    expect(configDiff("wj", null, "a")).toBeNull();
    expect(configDiff("wj", "a\n", "a\n")).toBeNull();
    expect(configDiff("wj", "min: 1\n", "min: 2\n")).toContain("+min: 2");
    const p = project();
    expect(toProjectView(p)).toMatchObject({ slug: "warehousejobs", segments: p.config.segments });
    expect(toProjectView(p).regions.find((r) => r.code === "EU")?.personalData).toBe("generic_inboxes_only");
    expect(toProject({ ...p, createdAt: new Date(0) }).config).toEqual(p.config);
    expect(projectConfigChanged(p, "me").payload).toEqual({
      slug: "warehousejobs",
      version: 1,
      hash: "h1",
      enabled: true,
      actor: "me",
    });
  });
});

describe("ProjectConfigLoaderService", () => {
  let repo: MockProxy<ProjectRepository>;
  let audit: MockProxy<AuditService>;
  let outbox: MockProxy<OutboxService>;
  const tx = { run: <T>(fn: (t: unknown) => Promise<T>) => fn("TX") } as unknown as TransactionRunner;

  function setup(files: Record<string, string> | null) {
    const dir = mkdtempSync(join(tmpdir(), "le-proj-"));
    if (files) {
      mkdirSync(join(dir, "projects"));
      for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "projects", name), text);
    }
    repo = mock<ProjectRepository>();
    audit = mock<AuditService>();
    outbox = mock<OutboxService>();
    const config = { get: () => dir } as unknown as ConfigService<never, true>;
    return new ProjectConfigLoaderService(repo, tx, outbox, audit, config);
  }

  it("creates version 1 for a new project with audit and event", async () => {
    const svc = setup({ "warehousejobs.yaml": YAML, "notes.txt": "ignored" });
    repo.findBySlug.mockResolvedValue(null);
    repo.saveVersion.mockResolvedValue(project());
    await svc.onApplicationBootstrap();
    expect(repo.saveVersion).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "warehousejobs", diff: null, yaml: YAML }),
      "TX",
    );
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "project.created" }), "TX");
    expect(outbox.record).toHaveBeenCalledWith(
      "TX",
      expect.objectContaining({ name: "ProjectConfigChanged" }),
    );
  });

  it("skips unchanged files and diffs changed ones", async () => {
    const svc = setup({ "warehousejobs.yaml": YAML });
    repo.findBySlug.mockResolvedValue(
      project({ configHash: createHash("sha256").update(YAML).digest("hex") }),
    );
    expect((await svc.reload("me")).loaded).toEqual([{ slug: "warehousejobs", version: 1, changed: false }]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "project.reload", actor: "me" }),
    );
    repo.findBySlug.mockResolvedValue(project({ configHash: "old" }));
    repo.latestYaml.mockResolvedValue(YAML.replace("min_score: 0.6", "min_score: 0.5"));
    repo.saveVersion.mockResolvedValue(project({ configVersion: 2 }));
    expect((await svc.reload(null)).loaded).toEqual([{ slug: "warehousejobs", version: 2, changed: true }]);
    expect(repo.saveVersion.mock.calls.at(-1)?.[0].diff).toContain("min_score");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "project.config_updated" }),
      "TX",
    );
  });

  it("rejects invalid files and slug/file-name mismatches; boot fails closed", async () => {
    const svc = setup({
      "warehousejobs.yaml": YAML.replace("min_score: 0.6", "min_score: 7"),
      "other.yaml": YAML,
    });
    const res = await svc.reload(null);
    expect(res.loaded).toEqual([]);
    expect(res.rejected.map((r) => r.file)).toEqual(["other.yaml", "warehousejobs.yaml"]);
    expect(res.rejected[0].errors[0]).toMatch(/expected "other"/);
    await expect(svc.onApplicationBootstrap()).rejects.toBeInstanceOf(ConfigError);
    const failing = setup({ "warehousejobs.yaml": YAML });
    repo.findBySlug.mockRejectedValue(new Error("db down"));
    expect((await failing.reload(null)).rejected[0].errors).toEqual(["db down"]);
    repo.findBySlug.mockRejectedValue("weird");
    expect((await failing.reload(null)).rejected[0].errors).toEqual(["weird"]);
  });

  it("reports a missing directory, and the worker skips boot loading", async () => {
    const svc = setup(null);
    expect((await svc.reload(null)).rejected[0].errors).toEqual(["projects directory not found"]);
    process.env.PROCESS_ROLE = "worker";
    await expect(svc.onApplicationBootstrap()).resolves.toBeUndefined();
    delete process.env.PROCESS_ROLE;
  });
});

describe("ProjectsService and controller", () => {
  it("lists, gets, returns config and versions, and 404s", async () => {
    const repo = mock<ProjectRepository>();
    const svc = new ProjectsService(repo);
    repo.findAll.mockResolvedValue([project()]);
    repo.findBySlug.mockImplementation(async (s) => (s === "warehousejobs" ? project() : null));
    repo.latestVersion
      .mockResolvedValueOnce({ version: 1, hash: "h", yaml: "y", diff: null, loadedAt: new Date(0) })
      .mockResolvedValueOnce(null);
    repo.listVersions.mockResolvedValue({ rows: [], total: 0 });
    expect((await svc.list())[0]?.slug).toBe("warehousejobs");
    expect((await svc.get("warehousejobs")).name).toBe("WarehouseJobs.com");
    expect((await svc.getConfig("warehousejobs")).project.slug).toBe("warehousejobs");
    expect((await svc.activeConfig("warehousejobs")).version).toBe(1);
    await expect(svc.activeConfig("warehousejobs")).rejects.toBeInstanceOf(NotFoundError);
    expect((await svc.versions("warehousejobs", 1, 5)).meta.pageSize).toBe(5);
    await expect(svc.get("nope")).rejects.toBeInstanceOf(NotFoundError);

    const s = mock<ProjectsService>();
    const loader = mock<ProjectConfigLoaderService>();
    const ctrl = new ProjectsController(s, loader);
    await ctrl.list();
    await ctrl.get("x");
    await ctrl.config("x");
    await ctrl.versions("x", { page: 1 });
    await ctrl.reload({
      id: "u",
      email: "o@x.org",
      superAdmin: true,
      sessionId: "s",
      sessionExpiresAt: new Date(0),
    });
    expect(loader.reload).toHaveBeenCalledWith("o@x.org");
    expect(s.versions).toHaveBeenCalledWith("x", 1, undefined);
  });
});
