import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "@core/config";
import { ConfigError } from "@core/error";
import { signLink, verifyLink, type LinkPurpose } from "../domain/links.js";

const DEV_SECRET = "lead-engine-development-only-link-secret";

/**
 * Public links in outreach email: one-click unsubscribe and the tracked media-kit link. They are signed with
 * SESSION_SECRET (required in production) and served under the admin app's address, which proxies /api.
 */
@Injectable()
export class OutreachLinksService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get secret(): string {
    const s = this.config.get("SESSION_SECRET", { infer: true });
    if (s) return s;
    if (this.config.get("NODE_ENV", { infer: true }) === "production")
      throw new ConfigError("SESSION_SECRET must be set to sign unsubscribe links");
    return DEV_SECRET;
  }

  private url(path: string): string {
    return `${this.config.get("APP_BASE_URL", { infer: true }).replace(/\/+$/, "")}/api/v1/o/${path}`;
  }

  unsubscribeUrl(draftId: string): string {
    return this.url(`u/${signLink(this.secret, "unsubscribe", draftId)}`);
  }

  mediaKitLink(draftId: string): string {
    return this.url(`m/${signLink(this.secret, "media-kit", draftId)}`);
  }

  verify(purpose: LinkPurpose, token: string): string | null {
    return verifyLink(this.secret, purpose, token);
  }
}
