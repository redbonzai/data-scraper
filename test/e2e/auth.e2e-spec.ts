import { PrismaService } from "@core/database";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { createTestApp, CSRF, signInAs, type FakeGoogle } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

function cookieValue(setCookie: string[] | string | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const c = list.find((x) => x.startsWith(`${name}=`));
  return c?.split(";")[0];
}

describe("Google sign-in (e2e)", () => {
  let app: NestExpressApplication;
  let google: FakeGoogle;

  beforeAll(async () => ({ app, google } = await createTestApp()));
  beforeEach(async () => resetDatabase(app));
  afterAll(async () => app.close());

  async function signIn(
    email: string,
    opts: { verified?: boolean; returnTo?: string; tamperState?: boolean } = {},
  ) {
    google.next = { email, emailVerified: opts.verified ?? true };
    const start = await request(app.getHttpServer())
      .get(
        `/api/v1/auth/google/start${opts.returnTo ? `?returnTo=${encodeURIComponent(opts.returnTo)}` : ""}`,
      )
      .expect(302);
    expect(start.headers.location).toMatch(/^https:\/\/accounts\.google\.com\//);
    const state = new URL(start.headers.location).searchParams.get("state")!;
    const oidc = cookieValue(start.headers["set-cookie"], "le_oidc")!;
    expect(start.headers["set-cookie"][0]).toMatch(/HttpOnly/);
    return request(app.getHttpServer())
      .get(`/api/v1/auth/google/callback?code=good&state=${opts.tamperState ? "forged" : state}`)
      .set("Cookie", oidc)
      .expect(302);
  }

  it("signs in an allowed-domain admin, sets an HttpOnly session cookie and returns to the requested page", async () => {
    const res = await signIn("dispatcher@warehousejobs.com", { returnTo: "/settings/projects" });
    expect(res.headers.location).toBe("http://app.test/settings/projects");
    const session = cookieValue(res.headers["set-cookie"], "le_session")!;
    expect(
      (res.headers["set-cookie"] as unknown as string[]).find((c: string) => c.startsWith("le_session")),
    ).toMatch(/HttpOnly; SameSite=Lax/);
    const me = await request(app.getHttpServer()).get("/api/v1/me").set("Cookie", session).expect(200);
    expect(me.body.user).toMatchObject({
      email: "dispatcher@warehousejobs.com",
      superAdmin: false,
      name: "Test Admin",
    });
  });

  it("allows an email exception and grants super admin from SUPER_ADMIN_EMAILS", async () => {
    const partner = await signIn("partner@outside.io");
    expect(partner.headers.location).toBe("http://app.test/");
    const owner = await signIn("Owner@Example.org");
    const me = await request(app.getHttpServer())
      .get("/api/v1/me")
      .set("Cookie", cookieValue(owner.headers["set-cookie"], "le_session")!)
      .expect(200);
    expect(me.body.user).toMatchObject({ email: "owner@example.org", superAdmin: true });
  });

  it("denies unlisted and unverified accounts and records the denial", async () => {
    expect((await signIn("stranger@gmail.com")).headers.location).toBe(
      "http://app.test/sign-in?error=not_allowed",
    );
    expect((await signIn("x@warehousejobs.com", { verified: false })).headers.location).toBe(
      "http://app.test/sign-in?error=unverified",
    );
    const audit = await app
      .get(PrismaService)
      .auditLog.findMany({ where: { action: "auth.sign_in_denied" } });
    expect(audit.map((a) => a.actor).sort()).toEqual(["stranger@gmail.com", "x@warehousejobs.com"]);
  });

  it("rejects a forged state, a missing state cookie and a failed code exchange", async () => {
    expect((await signIn("a@warehousejobs.com", { tamperState: true })).headers.location).toBe(
      "http://app.test/sign-in?error=state",
    );
    const noCookie = await request(app.getHttpServer())
      .get("/api/v1/auth/google/callback?code=good&state=x")
      .expect(302);
    expect(noCookie.headers.location).toBe("http://app.test/sign-in?error=state");
    const start = await request(app.getHttpServer()).get("/api/v1/auth/google/start").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state")!;
    const bad = await request(app.getHttpServer())
      .get(`/api/v1/auth/google/callback?code=bad&state=${state}`)
      .set("Cookie", cookieValue(start.headers["set-cookie"], "le_oidc")!);
    expect(bad.headers.location).toBe("http://app.test/sign-in?error=google");
  });

  it("never redirects off-site after sign-in", async () => {
    expect((await signIn("a@warehousejobs.com", { returnTo: "//evil.example/x" })).headers.location).toBe(
      "http://app.test/",
    );
    expect((await signIn("b@warehousejobs.com", { returnTo: "https://evil.example" })).headers.location).toBe(
      "http://app.test/",
    );
  });

  it("signs out: the session stops working", async () => {
    const cookie = await signInAs(app, "a@warehousejobs.com");
    await request(app.getHttpServer()).post("/api/v1/auth/logout").set("Cookie", cookie).expect(403); // no CSRF header
    await request(app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .set(CSRF)
      .expect(204);
    await request(app.getHttpServer()).get("/api/v1/me").set("Cookie", cookie).expect(401);
  });

  it("returns 401 in the contract shape without a session", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/me").expect(401);
    expect(res.body).toEqual({ error: { code: "UNAUTHORIZED", message: "Sign in required" } });
    await request(app.getHttpServer()).get("/api/v1/me").set("Cookie", "le_session=forged").expect(401);
  });
});
