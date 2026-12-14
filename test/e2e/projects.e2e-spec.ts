import type { NestExpressApplication } from "@nestjs/platform-express";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import request from "supertest";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Projects and provider status (e2e)", () => {
  let app: NestExpressApplication;
  let owner: string;
  let admin: string;
  const configDir = mkdtempSync(join(tmpdir(), "le-config-"));
  const projectFile = join(configDir, "projects", "warehousejobs.yaml");
  const original = readFileSync(resolve(__dirname, "../../config/projects/warehousejobs.yaml"), "utf8");
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    mkdirSync(join(configDir, "projects"));
    copyFileSync(resolve(__dirname, "../../config/providers.yaml"), join(configDir, "providers.yaml"));
    writeFileSync(projectFile, original);
    process.env.CONFIG_DIR = configDir;
    ({ app } = await createTestApp());
  });
  beforeEach(async () => {
    writeFileSync(projectFile, original);
    await resetDatabase(app);
    owner = await signInAs(app, "owner@example.org");
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => {
    await app.close();
    process.env.CONFIG_DIR = "./config";
  });

  it("lists and returns the warehousejobs project loaded from YAML", async () => {
    const list = await http().get("/api/v1/projects").set("Cookie", admin).expect(200);
    expect(list.body).toHaveLength(1);
    const p = await http().get("/api/v1/projects/warehousejobs").set("Cookie", admin).expect(200);
    expect(p.body).toMatchObject({
      slug: "warehousejobs",
      name: "WarehouseJobs.com",
      connector: "warehousejobs",
      enabled: true,
      configVersion: 1,
      segments: ["smb_employer", "staffing_agency", "enterprise"],
    });
    expect(p.body.regions.find((r: { code: string }) => r.code === "EU")).toEqual({
      code: "EU",
      enabled: false,
      personalData: "generic_inboxes_only",
    });
    await http().get("/api/v1/projects/nope").set("Cookie", admin).expect(404);
  });

  it("shows the active YAML; a changed file becomes version 2 with a diff; an invalid file is rejected and v2 stays active", async () => {
    const v1 = await http().get("/api/v1/projects/warehousejobs/config").set("Cookie", admin).expect(200);
    expect(v1.body).toMatchObject({ version: 1, diff: null });
    expect(v1.body.yaml).toContain("slug: warehousejobs");

    writeFileSync(projectFile, original.replace("min_score: 0.6", "min_score: 0.7"));
    await http().post("/api/v1/projects/reload").set("Cookie", admin).set(CSRF).expect(403);
    const reload = await http().post("/api/v1/projects/reload").set("Cookie", owner).set(CSRF).expect(201);
    expect(reload.body).toEqual({
      loaded: [{ slug: "warehousejobs", version: 2, changed: true }],
      rejected: [],
    });
    const v2 = await http().get("/api/v1/projects/warehousejobs/config").set("Cookie", admin).expect(200);
    expect(v2.body.diff).toContain("-  min_score: 0.6");
    expect(v2.body.diff).toContain("+  min_score: 0.7");

    writeFileSync(
      projectFile,
      original.replace("personal_data: generic_inboxes_only }   # Decision 0006", "personal_data: full }"),
    );
    const bad = await http().post("/api/v1/projects/reload").set("Cookie", owner).set(CSRF).expect(201);
    expect(bad.body.loaded).toEqual([]);
    expect(bad.body.rejected[0].errors.join()).toMatch(/Decision 0006/);
    expect((await http().get("/api/v1/projects/warehousejobs").set("Cookie", admin)).body.configVersion).toBe(
      2,
    );

    const versions = await http()
      .get("/api/v1/projects/warehousejobs/config/versions?pageSize=1")
      .set("Cookie", admin)
      .expect(200);
    expect(versions.body.meta).toMatchObject({ total: 2, pageSize: 1, totalPages: 2 });
    expect(versions.body.data[0].version).toBe(2);
  });

  it("an unchanged file does not create a new version", async () => {
    const reload = await http().post("/api/v1/projects/reload").set("Cookie", owner).set(CSRF).expect(201);
    expect(reload.body.loaded).toEqual([{ slug: "warehousejobs", version: 1, changed: false }]);
  });

  it("reports provider status without key values", async () => {
    process.env.SERPER_API_KEY = "secret-value";
    const res = await http().get("/api/v1/config/providers").set("Cookie", admin).expect(200);
    expect(res.body.find((p: { name: string }) => p.name === "serper")).toEqual({
      category: "search",
      name: "serper",
      enabled: true,
      default: true,
      keyConfigured: true,
    });
    expect(JSON.stringify(res.body)).not.toContain("secret-value");
    delete process.env.SERPER_API_KEY;
  });
});
