import { Inject, Injectable } from "@nestjs/common";
import type { LoadedYaml } from "./yaml-loader.js";
import type { ProvidersConfig } from "./providers.schema.js";

export const PROVIDERS_CONFIG = Symbol("PROVIDERS_CONFIG");

export interface ProviderStatus {
  category: "search" | "job_feed" | "enrichment" | "llm" | "outreach" | "google";
  name: string;
  enabled: boolean;
  default: boolean;
  keyConfigured: boolean;
}

/** Read access to config/providers.yaml (loaded and validated once at startup). Never exposes secret values. */
@Injectable()
export class ProvidersConfigService {
  constructor(@Inject(PROVIDERS_CONFIG) private readonly loaded: LoadedYaml<ProvidersConfig>) {}

  get config(): ProvidersConfig {
    return this.loaded.value;
  }

  get hash(): string {
    return this.loaded.hash;
  }

  /** Reads the secret named by an `*_env` key. Returns undefined when unset or blank. */
  secret(envName: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
    const v = env[envName];
    return v && v.trim() !== "" ? v.trim() : undefined;
  }

  status(env: NodeJS.ProcessEnv = process.env): ProviderStatus[] {
    const c = this.config;
    const has = (name: string) => this.secret(name, env) !== undefined;
    const out: ProviderStatus[] = [];
    for (const [name, p] of Object.entries(c.search.providers)) {
      out.push({
        category: "search",
        name,
        enabled: p.enabled,
        default: c.search.default === name,
        keyConfigured: has(p.api_key_env),
      });
    }
    out.push({
      category: "job_feed",
      name: "jooble",
      enabled: c.job_feeds.jooble.enabled,
      default: false,
      keyConfigured: has(c.job_feeds.jooble.api_key_env),
    });
    for (const [name, p] of Object.entries(c.enrichment.providers)) {
      out.push({
        category: "enrichment",
        name,
        enabled: p.enabled,
        default: false,
        keyConfigured: has(p.api_key_env),
      });
    }
    out.push({
      category: "llm",
      name: c.llm_extraction.provider,
      enabled: c.llm_extraction.enabled,
      default: true,
      keyConfigured: has(c.llm_extraction.api_key_env),
    });
    out.push({
      category: "outreach",
      name: "mailchimp",
      enabled: c.outreach.mailchimp.enabled,
      default: false,
      keyConfigured: has(c.outreach.mailchimp.api_key_env),
    });
    out.push({
      category: "google",
      name: "oauth",
      enabled: true,
      default: true,
      keyConfigured: has(c.google.oauth_client_id_env) && has(c.google.oauth_client_secret_env),
    });
    return out;
  }
}
