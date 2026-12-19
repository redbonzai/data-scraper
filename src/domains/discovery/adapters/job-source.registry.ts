import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProvidersConfigService, type Env } from "@core/config";
import { PoliteFetchService } from "@core/fetch";
import type { JobAdapterConfig } from "@domains/projects";
import { SEARCH_HTTP_FETCH } from "../discovery.tokens.js";
import type { TargetSource } from "../domain/target-source.js";
import { FakeJobSourceAdapter } from "./fake-job-source.adapter.js";
import { JibeAdapter } from "./jibe.adapter.js";
import { AtsFeedAdapter, JoobleAdapter, WorkdayAdapter } from "./job-api.adapters.js";
import { JobPagesAdapter } from "./job-pages.adapter.js";
import { JobSourceError, type JobSourceAdapter } from "./job-source.port.js";
import type { HttpFetch } from "./search-provider.port.js";

/** Builds the adapter a target source is read with. Website adapters only ever get the robots-aware fetcher. */
@Injectable()
export class JobSourceRegistry {
  constructor(
    private readonly providers: ProvidersConfigService,
    private readonly config: ConfigService<Env, true>,
    private readonly fetcher: PoliteFetchService,
    @Optional() @Inject(SEARCH_HTTP_FETCH) private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
  ) {}

  get usingFake(): boolean {
    return this.config.get("SEARCH_FAKE", { infer: true }) === true;
  }

  /** True for adapters that read the source's website (so robots.txt and our crawler identity matter). */
  static readsWebsite(adapter: JobAdapterConfig): boolean {
    return adapter.type === "jibe" || adapter.type === "job_pages";
  }

  build(source: Pick<TargetSource, "name" | "companyName">, adapter: JobAdapterConfig): JobSourceAdapter {
    if (this.usingFake) return new FakeJobSourceAdapter(source.name, source.companyName);
    switch (adapter.type) {
      case "jibe":
        return new JibeAdapter(adapter, this.fetcher);
      case "job_pages":
        return new JobPagesAdapter(adapter, this.fetcher);
      case "jooble": {
        const cfg = this.providers.config.job_feeds.jooble;
        const key = this.providers.secret(cfg.api_key_env);
        if (!cfg.enabled)
          throw new JobSourceError("Jooble is turned off in providers.yaml (job_feeds.jooble)");
        if (!key) throw new JobSourceError(`${cfg.api_key_env} is not set`);
        return new JoobleAdapter(adapter, key, this.fetchFn);
      }
      case "workday":
        return new WorkdayAdapter(adapter, this.fetchFn);
      default:
        return new AtsFeedAdapter(adapter, this.fetchFn);
    }
  }
}
