import type { ExecutionContext } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { OAuth2Client } from "google-auth-library";
import { mock } from "jest-mock-extended";
import type { AuditService } from "@core/audit";
import { AccessPolicyPort, AdminSessionGuard, SessionService, hashToken } from "@core/auth";
import { AuthController, MeController } from "@core/auth/auth.controller";
import { AuthService, OIDC_TTL_MS, safeReturnTo } from "@core/auth/auth.service";
import { CurrentAdmin, Public, SuperAdmin } from "@core/auth";
import { GoogleOidcClient } from "@core/auth/google-oidc.client";
import { signPayload, verifyPayload } from "@core/auth/signed-cookie";
import { ConfigError, ForbiddenError, NotFoundError, UnauthorizedError } from "@core/error";
import type { PrismaService } from "@core/database";
import { makeProvidersConfig } from "@test/helpers/providers-config";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";

const SECRET = "x".repeat(40);
const cfg = (v: Record<string, unknown>) =>
  ({ get: (k: string) => v[k] }) as unknown as ConfigService<never, true>;

describe("signed cookie", () => {
  it("round-trips and rejects tampering", () => {
    const v = signPayload({ a: 1 }, SECRET);
    expect(verifyPayload(v, SECRET)).toEqual({ a: 1 });
    expect(verifyPayload(v, "y".repeat(40))).toBeNull();
    expect(verifyPayload(`${v}x`, SECRET)).toBeNull();
    expect(verifyPayload(undefined, SECRET)).toBeNull();
    expect(verifyPayload("nodot", SECRET)).toBeNull();
    const [, mac] = v.split(".");
    const forgedBody = Buffer.from("not json").toString("base64url");
    const { createHmac } = jest.requireActual<typeof import("node:crypto")>("node:crypto");
    expect(
      verifyPayload(
        `${forgedBody}.${createHmac("sha256", SECRET).update(forgedBody).digest("base64url")}`,
        SECRET,
      ),
    ).toBeNull();
    expect(mac).toBeDefined();
  });
});

describe("safeReturnTo", () => {
  it.each([
    ["/settings", "/settings"],
    ["//evil.com", "/"],
    ["/\\evil.com", "/"],
    ["https://evil.com", "/"],
    [undefined, "/"],
    [`/${"a".repeat(600)}`, "/"],
  ])("%s → %s", (input, out) => expect(safeReturnTo(input)).toBe(out));
});

describe("GoogleOidcClient", () => {
  const env = { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", APP_BASE_URL: "https://app.example/" };

  it("builds the redirect URI and a PKCE authorization URL", () => {
    const generateAuthUrl = jest.fn().mockReturnValue("https://accounts.google.com/x");
    const factory = jest.fn().mockReturnValue({ generateAuthUrl });
    const g = new GoogleOidcClient(cfg(env), factory);
    expect(g.configured).toBe(true);
    expect(g.redirectUri).toBe("https://app.example/api/v1/auth/google/callback");
    expect(g.authorizationUrl({ state: "s", nonce: "n", codeChallenge: "c" })).toBe(
      "https://accounts.google.com/x",
    );
    expect(factory).toHaveBeenCalledWith("cid", "cs", "https://app.example/api/v1/auth/google/callback");
    expect(generateAuthUrl.mock.calls[0][0]).toMatchObject({
      state: "s",
      nonce: "n",
      code_challenge: "c",
      code_challenge_method: "S256",
      scope: ["openid", "email", "profile"],
    });
  });

  it("exchanges a code and verifies the ID token for our audience", async () => {
    const verifyIdToken = jest.fn().mockResolvedValue({
      getPayload: () => ({
        email: "a@b.co",
        email_verified: true,
        sub: "1",
        name: "A",
        picture: "p",
        nonce: "n",
      }),
    });
    const client = {
      getToken: jest.fn().mockResolvedValue({ tokens: { id_token: "t" } }),
      verifyIdToken,
    } as unknown as OAuth2Client;
    const g = new GoogleOidcClient(cfg(env), () => client);
    expect(await g.exchange("code", "verifier")).toEqual({
      email: "a@b.co",
      emailVerified: true,
      sub: "1",
      name: "A",
      picture: "p",
      nonce: "n",
    });
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: "t", audience: "cid" });
  });

  it("rejects missing tokens, missing email and missing configuration", async () => {
    const noToken = { getToken: jest.fn().mockResolvedValue({ tokens: {} }) } as unknown as OAuth2Client;
    await expect(new GoogleOidcClient(cfg(env), () => noToken).exchange("c", "v")).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    const noEmail = {
      getToken: jest.fn().mockResolvedValue({ tokens: { id_token: "t" } }),
      verifyIdToken: jest.fn().mockResolvedValue({ getPayload: () => ({ sub: "1" }) }),
    } as unknown as OAuth2Client;
    await expect(new GoogleOidcClient(cfg(env), () => noEmail).exchange("c", "v")).rejects.toThrow(
      /no email/,
    );
    const minimal = {
      getToken: jest.fn().mockResolvedValue({ tokens: { id_token: "t" } }),
      verifyIdToken: jest.fn().mockResolvedValue({ getPayload: () => ({ sub: "1", email: "a@b.co" }) }),
    } as unknown as OAuth2Client;
    expect(await new GoogleOidcClient(cfg(env), () => minimal).exchange("c", "v")).toMatchObject({
      emailVerified: false,
      name: null,
      picture: null,
      nonce: null,
    });
    const none = new GoogleOidcClient(cfg({ APP_BASE_URL: "http://x" }));
    expect(none.configured).toBe(false);
    expect(() => none.authorizationUrl({ state: "s", nonce: "n", codeChallenge: "c" })).toThrow(ConfigError);
    expect(
      new GoogleOidcClient(cfg(env)).authorizationUrl({ state: "s", nonce: "n", codeChallenge: "c" }),
    ).toContain("accounts.google.com");
  });
});

describe("SessionService", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const providers = makeProvidersConfig();

  function setup(row: Record<string, unknown> | null) {
    const prisma = {
      adminSession: {
        create: jest.fn(async ({ data }) => ({ id: "s1", ...data })),
        findUnique: jest.fn().mockResolvedValue(row),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    } as unknown as PrismaService;
    return { prisma, svc: new SessionService(prisma, providers, () => now) };
  }

  it("creates a random token and stores only its hash with an absolute expiry", async () => {
    const { svc, prisma } = setup(null);
    const s = await svc.create("u1", "a@b.co", { userAgent: "UA", ip: "1.2.3.4" });
    expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.expiresAt.getTime() - now.getTime()).toBe(7 * 86_400_000);
    const data = (prisma.adminSession.create as jest.Mock).mock.calls[0][0].data;
    expect(data.tokenHash).toBe(hashToken(s.token));
    expect(JSON.stringify(data)).not.toContain(s.token);
    await svc.create("u1", "a@b.co");
    expect((prisma.adminSession.create as jest.Mock).mock.calls[1][0].data).toMatchObject({
      userAgent: null,
      ip: null,
    });
  });

  it("resolves live sessions and touches last-seen at most once a minute", async () => {
    const live = {
      id: "s1",
      revokedAt: null,
      expiresAt: new Date(now.getTime() + 1000),
      lastSeenAt: new Date(now.getTime() - 120_000),
    };
    const { svc, prisma } = setup(live);
    expect(await svc.resolve("tok")).toBe(live);
    expect(prisma.adminSession.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { lastSeenAt: now },
    });
    const fresh = setup({ ...live, lastSeenAt: now });
    await fresh.svc.resolve("tok");
    expect(fresh.prisma.adminSession.update).not.toHaveBeenCalled();
  });

  it("rejects missing, unknown, revoked, idle and expired sessions", async () => {
    expect(await setup(null).svc.resolve(undefined)).toBeNull();
    expect(await setup(null).svc.resolve("x")).toBeNull();
    expect(await setup({ revokedAt: now, expiresAt: now, lastSeenAt: now }).svc.resolve("x")).toBeNull();
    expect(
      await setup({
        revokedAt: null,
        expiresAt: new Date(now.getTime() + 1e9),
        lastSeenAt: new Date(now.getTime() - 13 * 3_600_000),
      }).svc.resolve("x"),
    ).toBeNull();
    expect(await setup({ revokedAt: null, expiresAt: now, lastSeenAt: now }).svc.resolve("x")).toBeNull();
  });

  it("revokes", async () => {
    const { svc, prisma } = setup(null);
    await svc.revoke("s1");
    expect(prisma.adminSession.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", revokedAt: null },
      data: { revokedAt: now },
    });
  });
});

describe("AdminSessionGuard", () => {
  const session = {
    id: "s1",
    adminUserId: "u1",
    email: "a@warehousejobs.com",
    expiresAt: new Date(1e13),
    lastSeenAt: new Date(),
    revokedAt: null,
  };

  function ctx(opts: {
    method?: string;
    headers?: Record<string, string>;
    cookie?: string;
    type?: string;
    meta?: Record<string, boolean>;
  }) {
    const req: Record<string, unknown> = {
      method: opts.method ?? "GET",
      headers: opts.headers ?? {},
      cookies: opts.cookie ? { le_session: opts.cookie } : {},
    };
    const reflector = new Reflector();
    jest
      .spyOn(reflector, "getAllAndOverride")
      .mockImplementation((key: unknown) => opts.meta?.[key as string] ?? false);
    const c = {
      getType: () => opts.type ?? "http",
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { c, req, reflector };
  }

  function guard(reflector: Reflector, resolved: unknown, decision = { allowed: true, superAdmin: false }) {
    const sessions = mock<SessionService>();
    sessions.resolve.mockResolvedValue(resolved as never);
    const policy = mock<AccessPolicyPort>();
    policy.evaluate.mockResolvedValue(decision);
    return { g: new AdminSessionGuard(reflector, sessions, policy), sessions };
  }

  it("lets public routes and non-HTTP contexts through", async () => {
    const pub = ctx({ meta: { isPublic: true } });
    expect(await guard(pub.reflector, null).g.canActivate(pub.c)).toBe(true);
    const rpc = ctx({ type: "rpc" });
    expect(await guard(rpc.reflector, null).g.canActivate(rpc.c)).toBe(true);
  });

  it("requires a live session and attaches the admin", async () => {
    const none = ctx({});
    await expect(guard(none.reflector, null).g.canActivate(none.c)).rejects.toBeInstanceOf(UnauthorizedError);
    const ok = ctx({ cookie: "t" });
    expect(await guard(ok.reflector, session).g.canActivate(ok.c)).toBe(true);
    expect(ok.req.admin).toMatchObject({
      id: "u1",
      email: "a@warehousejobs.com",
      superAdmin: false,
      sessionId: "s1",
    });
    const noCookies = ctx({});
    delete noCookies.req.cookies;
    await expect(guard(noCookies.reflector, null).g.canActivate(noCookies.c)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("revokes the session when access was removed", async () => {
    const c = ctx({ cookie: "t" });
    const { g, sessions } = guard(c.reflector, session, { allowed: false, superAdmin: false });
    await expect(g.canActivate(c.c)).rejects.toThrow(/Access has been removed/);
    expect(sessions.revoke).toHaveBeenCalledWith("s1");
  });

  it("requires the CSRF header on writes and super admin where marked", async () => {
    const post = ctx({ cookie: "t", method: "POST" });
    await expect(guard(post.reflector, session).g.canActivate(post.c)).rejects.toBeInstanceOf(ForbiddenError);
    const postOk = ctx({ cookie: "t", method: "POST", headers: { "x-requested-with": "lead-engine" } });
    expect(await guard(postOk.reflector, session).g.canActivate(postOk.c)).toBe(true);
    const sa = ctx({ cookie: "t", meta: { superAdmin: true } });
    await expect(guard(sa.reflector, session).g.canActivate(sa.c)).rejects.toThrow(/Super admin required/);
    const saOk = ctx({ cookie: "t", meta: { superAdmin: true } });
    expect(
      await guard(saOk.reflector, session, { allowed: true, superAdmin: true }).g.canActivate(saOk.c),
    ).toBe(true);
  });
});

describe("AuthService", () => {
  const identity = {
    email: "A@warehousejobs.com",
    emailVerified: true,
    sub: "g1",
    name: "A",
    picture: null,
    nonce: "",
  };

  function setup(
    opts: {
      allowed?: boolean;
      exchange?: () => Promise<unknown>;
      secret?: string;
      configured?: boolean;
    } = {},
  ) {
    let clock = 1_000_000;
    let lastNonce = "";
    const google = {
      configured: opts.configured ?? true,
      authorizationUrl: jest.fn((p: { nonce: string }) => {
        lastNonce = p.nonce;
        return "https://accounts.google.com/auth";
      }),
      exchange: jest.fn(opts.exchange ?? (async () => ({ ...identity, nonce: lastNonce }))),
    } as unknown as GoogleOidcClient;
    const sessions = mock<SessionService>();
    sessions.create.mockResolvedValue({ token: "tok", expiresAt: new Date(2e12), id: "s1" });
    const audit = mock<AuditService>();
    const policy = mock<AccessPolicyPort>();
    policy.evaluate.mockResolvedValue({ allowed: opts.allowed ?? true, superAdmin: false });
    policy.recordSignIn.mockResolvedValue("u1");
    const svc = new AuthService(
      google,
      sessions,
      audit,
      policy,
      () => ("secret" in opts ? opts.secret : SECRET),
      () => clock,
    );
    return { svc, google, sessions, audit, policy, tick: (ms: number) => (clock += ms) };
  }

  const stateOf = (cookie: string) => verifyPayload<{ state: string }>(cookie, SECRET)!.state;

  it("signs in an allowed, verified account and lower-cases the email", async () => {
    const { svc, policy, sessions, audit } = setup();
    const { url, cookie } = svc.start("/settings");
    expect(url).toContain("accounts.google.com");
    const res = await svc.callback({ code: "c", state: stateOf(cookie) }, cookie, { ip: "1.1.1.1" });
    expect(res).toEqual({ ok: true, token: "tok", expiresAt: new Date(2e12), returnTo: "/settings" });
    expect(policy.evaluate).toHaveBeenCalledWith("a@warehousejobs.com");
    expect(sessions.create).toHaveBeenCalledWith("u1", "a@warehousejobs.com", { ip: "1.1.1.1" });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.signed_in" }));
  });

  it("fails closed on state problems", async () => {
    const { svc, tick } = setup();
    const { cookie } = svc.start("/");
    expect(await svc.callback({ code: "c", state: "wrong" }, cookie, {})).toEqual({
      ok: false,
      error: "state",
    });
    expect(await svc.callback({ code: "c" }, cookie, {})).toEqual({ ok: false, error: "state" });
    expect(await svc.callback({ code: "c", state: stateOf(cookie) }, undefined, {})).toEqual({
      ok: false,
      error: "state",
    });
    tick(OIDC_TTL_MS + 1);
    expect(await svc.callback({ code: "c", state: stateOf(cookie) }, cookie, {})).toEqual({
      ok: false,
      error: "state",
    });
  });

  it("reports Google errors, nonce mismatch, unverified and unlisted accounts", async () => {
    const a = setup();
    const s1 = a.svc.start("/");
    expect(
      await a.svc.callback({ error: "access_denied", state: stateOf(s1.cookie) }, s1.cookie, {}),
    ).toEqual({ ok: false, error: "google" });
    const b = setup({ exchange: async () => Promise.reject(new Error("invalid_grant")) });
    const s2 = b.svc.start("/");
    expect(await b.svc.callback({ code: "c", state: stateOf(s2.cookie) }, s2.cookie, {})).toEqual({
      ok: false,
      error: "google",
    });
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- exercises the non-Error rejection path
    const b2 = setup({ exchange: async () => Promise.reject("weird") });
    const s2b = b2.svc.start("/");
    expect(await b2.svc.callback({ code: "c", state: stateOf(s2b.cookie) }, s2b.cookie, {})).toEqual({
      ok: false,
      error: "google",
    });
    const c = setup({ exchange: async () => ({ ...identity, nonce: "other" }) });
    const s3 = c.svc.start("/");
    expect(await c.svc.callback({ code: "c", state: stateOf(s3.cookie) }, s3.cookie, {})).toEqual({
      ok: false,
      error: "state",
    });
    const d = setup();
    (d.google.exchange as jest.Mock).mockImplementation(async () => ({
      ...identity,
      emailVerified: false,
      nonce: verifyPayload<{ nonce: string }>(s4.cookie, SECRET)!.nonce,
    }));
    const s4 = d.svc.start("/");
    expect(await d.svc.callback({ code: "c", state: stateOf(s4.cookie) }, s4.cookie, {})).toEqual({
      ok: false,
      error: "unverified",
    });
    const e = setup({ allowed: false });
    const s5 = e.svc.start("/");
    expect(await e.svc.callback({ code: "c", state: stateOf(s5.cookie) }, s5.cookie, {})).toEqual({
      ok: false,
      error: "not_allowed",
    });
    expect(e.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.sign_in_denied" }));
  });

  it("requires a session secret and Google configuration, and signs out", async () => {
    expect(() => setup({ secret: "short" }).svc.start("/")).toThrow(ConfigError);
    expect(() => setup({ secret: undefined }).svc.start("/")).toThrow(ConfigError);
    expect(() => setup({ configured: false }).svc.start("/")).toThrow(/not configured/);
    const { svc, sessions, audit } = setup();
    await svc.signOut("s1", "a@b.co");
    expect(sessions.revoke).toHaveBeenCalledWith("s1");
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.signed_out" }));
  });
});

describe("AuthController and MeController", () => {
  const config = cfg({ APP_BASE_URL: "https://app.example/", NODE_ENV: "production" });
  const res = () => ({ cookie: jest.fn(), clearCookie: jest.fn(), redirect: jest.fn() });

  it("start sets the state cookie and redirects; unconfigured sign-in goes to the sign-in page", () => {
    const auth = mock<AuthService>();
    auth.start.mockReturnValue({ url: "https://accounts.google.com/x", cookie: "c" });
    const r = res();
    new AuthController(auth, config).start("/x", r as never);
    expect(r.cookie).toHaveBeenCalledWith(
      "le_oidc",
      "c",
      expect.objectContaining({ httpOnly: true, secure: true, sameSite: "lax", path: "/api/v1/auth" }),
    );
    expect(r.redirect).toHaveBeenCalledWith(302, "https://accounts.google.com/x");
    auth.start.mockImplementation(() => {
      throw new ConfigError("x");
    });
    const r2 = res();
    new AuthController(auth, config).start(undefined, r2 as never);
    expect(r2.redirect).toHaveBeenCalledWith(302, "https://app.example/sign-in?error=not_configured");
    auth.start.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => new AuthController(auth, config).start(undefined, res() as never)).toThrow("boom");
  });

  it("callback sets the session cookie or redirects with an error", async () => {
    const auth = mock<AuthService>();
    auth.callback
      .mockResolvedValueOnce({
        ok: true,
        token: "t",
        expiresAt: new Date(Date.now() + 60_000),
        returnTo: "/p",
      })
      .mockResolvedValueOnce({ ok: false, error: "not_allowed" });
    const ctrl = new AuthController(
      auth,
      cfg({ APP_BASE_URL: "http://localhost:5173", NODE_ENV: "development" }),
    );
    const r = res();
    await ctrl.callback(
      { code: "c", state: "s" },
      { cookies: { le_oidc: "x" }, headers: { "user-agent": "UA" }, ip: "1.1.1.1" } as never,
      r as never,
    );
    expect(auth.callback).toHaveBeenCalledWith({ code: "c", state: "s" }, "x", {
      userAgent: "UA",
      ip: "1.1.1.1",
    });
    expect(r.cookie).toHaveBeenCalledWith(
      "le_session",
      "t",
      expect.objectContaining({ secure: false, httpOnly: true }),
    );
    expect(r.redirect).toHaveBeenCalledWith(302, "http://localhost:5173/p");
    const r2 = res();
    await ctrl.callback({}, { cookies: {}, headers: {} } as never, r2 as never);
    expect(r2.redirect).toHaveBeenCalledWith(302, "http://localhost:5173/sign-in?error=not_allowed");
  });

  it("logout revokes and clears the cookie; me returns the user with session expiry", async () => {
    const auth = mock<AuthService>();
    const r = res();
    const admin = {
      id: "u1",
      email: "a@b.co",
      superAdmin: true,
      sessionId: "s1",
      sessionExpiresAt: new Date(5),
    };
    await new AuthController(auth, config).logout(admin, r as never);
    expect(auth.signOut).toHaveBeenCalledWith("s1", "a@b.co");
    expect(r.clearCookie).toHaveBeenCalledWith("le_session", { path: "/" });
    const policy = mock<AccessPolicyPort>();
    policy.findAdminUser
      .mockResolvedValueOnce({
        id: "u1",
        email: "a@b.co",
        name: null,
        pictureUrl: null,
        superAdmin: false,
        lastSignInAt: null,
        createdAt: new Date(0),
      })
      .mockResolvedValueOnce(null);
    expect(await new MeController(policy).me(admin)).toMatchObject({
      user: { superAdmin: true },
      sessionExpiresAt: new Date(5),
    });
    await expect(new MeController(policy).me(admin)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("decorators", () => {
  it("CurrentAdmin returns the attached admin or throws", () => {
    class T {
      m(@CurrentAdmin() _a: unknown) {}
    }
    const meta = Reflect.getMetadata(ROUTE_ARGS_METADATA, T, "m") as Record<
      string,
      { factory: (d: unknown, c: ExecutionContext) => unknown }
    >;
    const factory = Object.values(meta)[0].factory;
    const c = (admin?: unknown) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ admin }) }) }) as unknown as ExecutionContext;
    expect(factory(undefined, c({ id: "u1" }))).toEqual({ id: "u1" });
    expect(() => factory(undefined, c())).toThrow(UnauthorizedError);
    expect(SuperAdmin()).toBeInstanceOf(Function);
    expect(Public()).toBeInstanceOf(Function);
  });
});
