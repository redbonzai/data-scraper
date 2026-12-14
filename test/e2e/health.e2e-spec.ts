import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/configure-app";

describe("GET /api/health (e2e)", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication<NestExpressApplication>());
    await app.init();
  });

  afterAll(async () => app.close());

  it("reports database and redis up without a session", async () => {
    const res = await request(app.getHttpServer()).get("/api/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", checks: { database: "up", redis: "up" } });
  });

  it("returns the contract's error shape for unknown routes", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/does-not-exist").expect(404);
    expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: "Cannot GET /api/v1/does-not-exist" } });
  });
});
