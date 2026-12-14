import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { AuditService } from "../audit/audit.service.js";
import { ConfigError } from "../error/app-error.js";
import { ACCESS_POLICY, AccessPolicyPort } from "./access-policy.port.js";
import { GoogleOidcClient } from "./google-oidc.client.js";
import { SessionService } from "./session.service.js";
import { signPayload, verifyPayload } from "./signed-cookie.js";

export const OIDC_TTL_MS = 10 * 60_000;

interface OidcState extends Record<string, unknown> {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  iat: number;
}

export type CallbackResult =
  | { ok: true; token: string; expiresAt: Date; returnTo: string }
  | { ok: false; error: "state" | "google" | "unverified" | "not_allowed" };

/** Only same-origin paths ("/x"), never "//host" or absolute URLs (open-redirect guard). */
export function safeReturnTo(raw: unknown): string {
  return typeof raw === "string" && /^\/(?![/\\])/.test(raw) && raw.length <= 500 ? raw : "/";
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly google: GoogleOidcClient,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    @Inject(ACCESS_POLICY) private readonly policy: AccessPolicyPort,
    private readonly secret: () => string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** Builds the Google authorization URL and the signed state cookie value. */
  start(returnTo: unknown): { url: string; cookie: string } {
    const secret = this.requireSecret();
    if (!this.google.configured)
      throw new ConfigError("Google sign-in is not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)");
    const state = randomBytes(24).toString("base64url");
    const nonce = randomBytes(24).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const url = this.google.authorizationUrl({ state, nonce, codeChallenge: challenge });
    const cookie = signPayload(
      { state, nonce, verifier, returnTo: safeReturnTo(returnTo), iat: this.now() } satisfies OidcState,
      secret,
    );
    return { url, cookie };
  }

  async callback(
    q: { code?: string; state?: string; error?: string },
    oidcCookie: string | undefined,
    meta: { userAgent?: string; ip?: string },
  ): Promise<CallbackResult> {
    const saved = verifyPayload<OidcState>(oidcCookie, this.requireSecret());
    if (!saved || !q.state || saved.state !== q.state || this.now() - saved.iat > OIDC_TTL_MS)
      return { ok: false, error: "state" };
    if (q.error || !q.code) return { ok: false, error: "google" };

    let identity;
    try {
      identity = await this.google.exchange(q.code, saved.verifier);
    } catch (err) {
      this.logger.warn(`Google code exchange failed: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, error: "google" };
    }
    if (identity.nonce !== saved.nonce) return { ok: false, error: "state" };
    const email = identity.email.trim().toLowerCase();
    if (!identity.emailVerified) {
      await this.audit.record({
        actor: email,
        action: "auth.sign_in_denied",
        entityType: "AdminUser",
        after: { reason: "unverified_email" },
      });
      return { ok: false, error: "unverified" };
    }
    const decision = await this.policy.evaluate(email);
    if (!decision.allowed) {
      await this.audit.record({
        actor: email,
        action: "auth.sign_in_denied",
        entityType: "AdminUser",
        after: { reason: "not_allowed" },
      });
      return { ok: false, error: "not_allowed" };
    }
    const adminUserId = await this.policy.recordSignIn({
      email,
      sub: identity.sub,
      name: identity.name,
      pictureUrl: identity.picture,
    });
    const session = await this.sessions.create(adminUserId, email, meta);
    await this.audit.record({
      actor: email,
      action: "auth.signed_in",
      entityType: "AdminUser",
      entityId: adminUserId,
    });
    return { ok: true, token: session.token, expiresAt: session.expiresAt, returnTo: saved.returnTo };
  }

  async signOut(sessionId: string, email: string): Promise<void> {
    await this.sessions.revoke(sessionId);
    await this.audit.record({
      actor: email,
      action: "auth.signed_out",
      entityType: "AdminSession",
      entityId: sessionId,
    });
  }

  private requireSecret(): string {
    const s = this.secret();
    if (!s || s.length < 32)
      throw new ConfigError("SESSION_SECRET must be set (32+ characters) for Google sign-in");
    return s;
  }
}
