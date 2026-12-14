import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import { configureApp } from "../../src/configure-app";
import { PrismaService } from "@core/database";
import { SessionService, SESSION_COOKIE } from "@core/auth";
import { GoogleOidcClient, type VerifiedIdentity } from "@core/auth/google-oidc.client";

export const TEST_ENV = {
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-secret",
  SESSION_SECRET: "s".repeat(48),
  SUPER_ADMIN_EMAILS: "owner@example.org",
  ADMIN_EMAIL_EXCEPTIONS: "partner@outside.io",
  APP_BASE_URL: "http://app.test",
};

/** Fake Google: authorization URL echoes the params; exchange returns the identity queued by the test. */
export class FakeGoogle {
  next: Partial<VerifiedIdentity> & { email: string } = { email: "someone@warehousejobs.com" };
  lastNonce: string | null = null;
  configured = true;
  redirectUri = "http://app.test/api/v1/auth/google/callback";
  authorizationUrl(p: { state: string; nonce: string; codeChallenge: string }): string {
    this.lastNonce = p.nonce;
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${p.state}&nonce=${p.nonce}&code_challenge=${p.codeChallenge}`;
  }
  async exchange(code: string): Promise<VerifiedIdentity> {
    if (code === "bad") throw new Error("invalid_grant");
    return {
      emailVerified: true,
      sub: `sub-${this.next.email}`,
      name: "Test Admin",
      picture: null,
      nonce: this.lastNonce,
      ...this.next,
    };
  }
}

export async function createTestApp(customize?: (b: TestingModuleBuilder) => TestingModuleBuilder) {
  Object.assign(process.env, TEST_ENV);
  // Imported lazily: ConfigModule reads process.env when app.module is first evaluated.
  const { AppModule } = await import("../../src/app.module.js");
  const google = new FakeGoogle();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(GoogleOidcClient)
    .useValue(google);
  if (customize) builder = customize(builder);
  const mod = await builder.compile();
  const app = configureApp(mod.createNestApplication<NestExpressApplication>());
  await app.init();
  return { app, google, prisma: app.get(PrismaService) };
}

/** Creates a real session for an email that the access rules allow; returns the Cookie header. */
export async function signInAs(app: NestExpressApplication, email: string): Promise<string> {
  const prisma = app.get(PrismaService);
  const user = await prisma.adminUser.upsert({ where: { email }, create: { email }, update: {} });
  const { token } = await app.get(SessionService).create(user.id, email);
  return `${SESSION_COOKIE}=${token}`;
}

export const CSRF = { "X-Requested-With": "lead-engine" };
