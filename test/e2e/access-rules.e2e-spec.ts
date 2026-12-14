import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Access rules (e2e)", () => {
  let app: NestExpressApplication;
  let owner: string;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => ({ app } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    owner = await signInAs(app, "owner@example.org");
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => app.close());

  it("lists the seeded rules (config domain, env exception, env super admin) for super admins only", async () => {
    const res = await http().get("/api/v1/access-rules").set("Cookie", owner).expect(200);
    expect(
      res.body.map((r: { kind: string; value: string; source: string; superAdmin: boolean }) => [
        r.kind,
        r.value,
        r.source,
        r.superAdmin,
      ]),
    ).toEqual([
      ["domain", "warehousejobs.com", "config", false],
      ["email", "owner@example.org", "env", true],
      ["email", "partner@outside.io", "env", false],
    ]);
    await http().get("/api/v1/access-rules").set("Cookie", admin).expect(403);
    await http().get("/api/v1/access-rules").expect(401);
  });

  it("adds an exception that works immediately, and removing it ends that admin's access on the next request", async () => {
    const created = await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "email", value: " Contractor@Gmail.com ", note: "Contractor" })
      .expect(201);
    expect(created.body).toMatchObject({
      kind: "email",
      value: "contractor@gmail.com",
      source: "ui",
      createdBy: "owner@example.org",
      active: true,
    });

    const contractor = await signInAs(app, "contractor@gmail.com");
    await http().get("/api/v1/me").set("Cookie", contractor).expect(200);

    await http()
      .patch(`/api/v1/access-rules/${created.body.id}`)
      .set("Cookie", owner)
      .set(CSRF)
      .send({ active: false })
      .expect(200);
    await http().get("/api/v1/me").set("Cookie", contractor).expect(401);

    const audit = await app
      .get(PrismaService)
      .auditLog.findMany({ where: { entityType: "AccessRule" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["access_rule.created", "access_rule.updated"]);
    const events = await app
      .get(PrismaService)
      .outboxEvent.findMany({ where: { name: "AccessRuleChanged" } });
    expect(events).toHaveLength(2);
  });

  it("validates input, rejects duplicates and super admin on domains", async () => {
    await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "domain", value: "not a domain" })
      .expect(422);
    await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "domain", value: "acme.com", superAdmin: true })
      .expect(422);
    await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "web", value: "x" })
      .expect(422);
    await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "domain", value: "acme.com", extra: 1 })
      .expect(422);
    const dup = await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "domain", value: "WAREHOUSEJOBS.com" })
      .expect(409);
    expect(dup.body.error.code).toBe("CONFLICT");
  });

  it("deletes only UI-created rules and keeps at least one super admin", async () => {
    const rules = (await http().get("/api/v1/access-rules").set("Cookie", owner)).body as {
      id: string;
      value: string;
    }[];
    const domainRule = rules.find((r) => r.value === "warehousejobs.com")!;
    await http().delete(`/api/v1/access-rules/${domainRule.id}`).set("Cookie", owner).set(CSRF).expect(409);

    const ui = await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "email", value: "second@x.io", superAdmin: true })
      .expect(201);
    await http().delete(`/api/v1/access-rules/${ui.body.id}`).set("Cookie", owner).set(CSRF).expect(204);
    await http().delete(`/api/v1/access-rules/${ui.body.id}`).set("Cookie", owner).set(CSRF).expect(404);
    await http()
      .patch("/api/v1/access-rules/not-a-uuid")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ active: false })
      .expect(400);
  });

  it("lists admin users and the audit log for super admins", async () => {
    const users = await http().get("/api/v1/admin-users").set("Cookie", owner).expect(200);
    expect(users.body.meta.total).toBe(2);
    expect(users.body.data.find((u: { email: string }) => u.email === "owner@example.org").superAdmin).toBe(
      true,
    );
    await http()
      .post("/api/v1/access-rules")
      .set("Cookie", owner)
      .set(CSRF)
      .send({ kind: "domain", value: "acme.com" })
      .expect(201);
    const log = await http()
      .get("/api/v1/audit-log?action=access_rule.created")
      .set("Cookie", owner)
      .expect(200);
    expect(log.body.data[0]).toMatchObject({
      actor: "owner@example.org",
      action: "access_rule.created",
      entityType: "AccessRule",
    });
    await http().get("/api/v1/audit-log").set("Cookie", admin).expect(403);
  });
});
