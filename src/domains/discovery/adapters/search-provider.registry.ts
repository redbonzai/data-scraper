import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProvidersConfigService, type Env } from "@core/config";
import { SEARCH_HTTP_FETCH } from "../discovery.tokens.js";
import { BraveAdapter } from "./brave.adapter.js";
import { FakeSearchAdapter } from "./fake-search.adapter.js";
import type { HttpFetch, SearchProvider } from "./search-provider.port.js";
import { SerpApiAdapter } from "./serpapi.adapter.js";
import { SerperAdapter } from "./serper.adapter.js";

export interface ProviderSettings {
  name: string;
  costPerCreditUsd: number;
  monthlyBudgetUsd: number;
  minIntervalMs: number;
}

/**
 * Builds search adapters from providers.yaml and the environment. `chain()` is the order to try for a run:
 * the profile's provider (or the default) first, then configured fallbacks; only enabled providers with a key.
 */
@Injectable()
export class SearchProviderRegistry {
  private readonly fake = new FakeSearchAdapter();
  private readonly cache = new Map<string, SearchProvider>();

  constructor(
    private readonly providers: ProvidersConfigService,
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(SEARCH_HTTP_FETCH) private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
  ) {}

  get usingFake(): boolean {
    return this.config.get("SEARCH_FAKE", { infer: true }) === true;
  }

  /** Provider names declared in providers.yaml (what a profile may choose). */
  names(): string[] {
    return Object.keys(this.providers.config.search.providers);
  }

  settings(name: string): ProviderSettings {
    if (name === "fake")
      return { name, costPerCreditUsd: 0, monthlyBudgetUsd: Number.POSITIVE_INFINITY, minIntervalMs: 0 };
    const p = this.providers.config.search.providers[name];
    if (!p) throw new Error(`Unknown search provider: ${name}`);
    return {
      name,
      costPerCreditUsd: p.cost_per_credit_usd,
      monthlyBudgetUsd: p.monthly_budget_usd,
      minIntervalMs: Math.ceil(1000 / p.max_qps),
    };
  }

  /** Ordered providers to try; empty when none is usable (no key set). */
  chain(preferred: string | null): SearchProvider[] {
    if (this.usingFake) return [this.fake];
    const s = this.providers.config.search;
    const order = [...new Set([preferred ?? s.default, s.default, ...s.fallbacks])];
    return order.map((n) => this.build(n)).filter((p): p is SearchProvider => p !== null);
  }

  private build(name: string): SearchProvider | null {
    const cfg = this.providers.config.search.providers[name];
    if (!cfg?.enabled) return null;
    const key = this.providers.secret(cfg.api_key_env);
    if (!key) return null;
    const cached = this.cache.get(name);
    if (cached) return cached;
    const adapter =
      name === "serper"
        ? new SerperAdapter(key, this.fetchFn)
        : name === "serpapi"
          ? new SerpApiAdapter(key, this.fetchFn)
          : name === "brave"
            ? new BraveAdapter(key, this.fetchFn)
            : null;
    if (adapter) this.cache.set(name, adapter);
    return adapter;
  }
}
