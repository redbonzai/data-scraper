import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import type { Env } from "../config/env.schema.js";
import { ConfigError, UnauthorizedError } from "../error/app-error.js";

export interface VerifiedIdentity {
  email: string;
  emailVerified: boolean;
  sub: string;
  name: string | null;
  picture: string | null;
  nonce: string | null;
}

/** Google OpenID Connect: authorization code flow with PKCE. Wraps google-auth-library. */
@Injectable()
export class GoogleOidcClient {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly factory: (id: string, secret: string, redirect: string) => OAuth2Client = (
      id,
      secret,
      redirect,
    ) => new OAuth2Client({ clientId: id, clientSecret: secret, redirectUri: redirect }),
  ) {}

  get configured(): boolean {
    return (
      !!this.config.get("GOOGLE_CLIENT_ID", { infer: true }) &&
      !!this.config.get("GOOGLE_CLIENT_SECRET", { infer: true })
    );
  }

  get redirectUri(): string {
    return `${this.config.get("APP_BASE_URL", { infer: true }).replace(/\/$/, "")}/api/v1/auth/google/callback`;
  }

  authorizationUrl(p: { state: string; nonce: string; codeChallenge: string }): string {
    return this.client().generateAuthUrl({
      scope: ["openid", "email", "profile"],
      access_type: "online",
      prompt: "select_account",
      state: p.state,
      nonce: p.nonce,
      code_challenge: p.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
  }

  async exchange(code: string, codeVerifier: string): Promise<VerifiedIdentity> {
    const client = this.client();
    const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: this.redirectUri });
    if (!tokens.id_token) throw new UnauthorizedError("Google did not return an ID token");
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: this.config.get("GOOGLE_CLIENT_ID", { infer: true })!,
    });
    const p = ticket.getPayload();
    if (!p?.email || !p.sub) throw new UnauthorizedError("Google ID token has no email");
    return {
      email: p.email,
      emailVerified: p.email_verified === true,
      sub: p.sub,
      name: p.name ?? null,
      picture: p.picture ?? null,
      nonce: (p as { nonce?: string }).nonce ?? null,
    };
  }

  private client(): OAuth2Client {
    const id = this.config.get("GOOGLE_CLIENT_ID", { infer: true });
    const secret = this.config.get("GOOGLE_CLIENT_SECRET", { infer: true });
    if (!id || !secret)
      throw new ConfigError("Google sign-in is not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)");
    return this.factory(id, secret, this.redirectUri);
  }
}
