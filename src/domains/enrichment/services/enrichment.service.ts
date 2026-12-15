import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProvidersConfigService, type Env } from "@core/config";
import { ApolloContactFinder } from "../adapters/apollo.adapter.js";
import { EnrichmentError, type ContactFinder, type HttpFetch } from "../adapters/contact-finder.port.js";
import { FakeContactFinder } from "../adapters/fake-contact-finder.js";
import {
  locationTiers,
  rankCandidates,
  searchKey,
  usableEmail,
  type PersonCandidate,
  type RevealedPerson,
} from "../domain/people.js";
import {
  ENRICHMENT_CLOCK,
  ENRICHMENT_HTTP_FETCH,
  ENRICHMENT_LOOKUP_REPOSITORY,
} from "../enrichment.tokens.js";
import { EnrichmentLookupRepository } from "../repositories/enrichment-lookup.repository.js";

export interface HiringPersonQuery {
  domain: string;
  /** Wanted titles, most wanted first. */
  titles: string[];
  city: string | null;
  state: string | null;
  country: string | null;
  /** The directed run behind the lookup, so credits can be shown per run. */
  runId: string | null;
}

export interface HiringPerson extends RevealedPerson {
  email: string;
}

export interface HiringPersonResult {
  person: HiringPerson | null;
  credits: number;
  /** What was tried, in order, in words for the admin. */
  steps: string[];
  /** Why nobody was found (null when a person was). */
  reason: string | null;
}

export interface EnrichmentUsage {
  provider: string;
  enabled: boolean;
  configured: boolean;
  usingFake: boolean;
  creditsPerMonth: number;
  usedThisMonth: number;
  remaining: number;
  monthStart: Date;
  byRun: { runId: string; credits: number }[];
}

const REVEAL_CACHE_DAYS = 180;
const DAY = 86_400_000;
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const where = (tier: string[]) => (tier.length ? `near ${tier[0].replace(/, US$/, "")}` : "anywhere");

/**
 * Finds the person hiring at a company: a free people search near the job (city, then state, then anywhere), then
 * a paid reveal of the best match. Searches and reveals are cached; reveals stop at the monthly credit cap.
 */
@Injectable()
export class EnrichmentService {
  private readonly logger = new Logger(EnrichmentService.name);

  constructor(
    @Inject(ENRICHMENT_LOOKUP_REPOSITORY) private readonly lookups: EnrichmentLookupRepository,
    private readonly providers: ProvidersConfigService,
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(ENRICHMENT_HTTP_FETCH) private readonly fetchFn: HttpFetch = (u, i) => fetch(u, i),
    @Optional() @Inject(ENRICHMENT_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  private get settings() {
    const e = this.providers.config.enrichment;
    const provider = e.hiring_contacts.provider;
    return { ...e.hiring_contacts, provider, account: e.providers[provider] };
  }

  private get usingFake(): boolean {
    return this.config.get("ENRICHMENT_FAKE", { infer: true }) === true;
  }

  /** The provider to use, or the reason there is none. */
  private finder(): ContactFinder | string {
    if (this.usingFake) return new FakeContactFinder();
    const { provider, account } = this.settings;
    if (!account) return `No enrichment provider named "${provider}" in providers.yaml`;
    if (!account.enabled) return `${provider} is turned off in providers.yaml`;
    if (provider !== "apollo") return `${provider} is not supported yet`;
    const key = this.providers.secret(account.api_key_env);
    if (!key) return `${account.api_key_env} is not set`;
    return new ApolloContactFinder(key, this.fetchFn);
  }

  async usage(): Promise<EnrichmentUsage> {
    const { provider, account } = this.settings;
    const since = monthStart(this.now());
    const used = await this.lookups.creditsSince(provider, since);
    const budget = account?.credits_per_month ?? 0;
    return {
      provider,
      enabled: account?.enabled ?? false,
      configured: typeof this.finder() !== "string",
      usingFake: this.usingFake,
      creditsPerMonth: budget,
      usedThisMonth: used,
      remaining: Math.max(0, budget - used),
      monthStart: since,
      byRun: (await this.lookups.creditsByRunSince(provider, since)).slice(0, 20),
    };
  }

  async findHiringPerson(q: HiringPersonQuery): Promise<HiringPersonResult> {
    const steps: string[] = [];
    const finder = this.finder();
    if (typeof finder === "string")
      return { person: null, credits: 0, steps: [`Apollo skipped: ${finder}`], reason: finder };
    const { cache_days, max_reveals_per_posting } = this.settings;
    const domain = q.domain.toLowerCase();
    let credits = 0;
    let reveals = 0;
    let candidatesSeen = 0;
    const tried = new Set<string>();
    try {
      for (const tier of locationTiers(q.city, q.state, q.country)) {
        const candidates = await this.search(
          finder,
          { domain, titles: q.titles, locations: tier },
          cache_days,
          q.runId,
        );
        const ranked = rankCandidates(candidates, q.titles).filter((c) => !tried.has(c.id));
        candidatesSeen += ranked.length;
        steps.push(
          `Apollo: ${ranked.length} matching ${ranked.length === 1 ? "person" : "people"} at ${domain} ${where(tier)}`,
        );
        for (const c of ranked) {
          if (reveals >= max_reveals_per_posting) break;
          tried.add(c.id);
          const cached = await this.lookups.findSince(
            finder.provider,
            "reveal",
            c.id,
            new Date(this.now().getTime() - REVEAL_CACHE_DAYS * DAY),
          );
          let person = (cached?.result as RevealedPerson | null | undefined) ?? null;
          if (!cached) {
            const { creditsPerMonth, usedThisMonth } = await this.usage();
            if (!this.usingFake && usedThisMonth + 1 > creditsPerMonth) {
              const reason = `Monthly Apollo credit cap reached (${usedThisMonth} of ${creditsPerMonth} used)`;
              steps.push(reason);
              return { person: null, credits, steps, reason };
            }
            const revealed = await finder.reveal(c.id);
            reveals++;
            credits += revealed.credits;
            person = revealed.person;
            await this.lookups.record(
              {
                provider: finder.provider,
                kind: "reveal",
                key: c.id,
                result: person,
                credits: revealed.credits,
                runId: q.runId,
              },
              this.now(),
            );
          }
          const email = person ? usableEmail(person, domain) : null;
          if (person && email) {
            steps.push(
              `Apollo: ${person.name}, ${person.title ?? "no title"}${cached ? " (already known)" : ""}`,
            );
            return { person: { ...person, email }, credits, steps, reason: null };
          }
          steps.push(`Apollo: skipped ${person?.name || c.firstName}: no verified work email at ${domain}`);
        }
        if (reveals >= max_reveals_per_posting) break;
      }
    } catch (err) {
      if (err instanceof EnrichmentError && !err.retryable) {
        steps.push(`Apollo: ${err.message}`);
        return { person: null, credits, steps, reason: err.message };
      }
      throw err;
    }
    const reason =
      candidatesSeen === 0
        ? `Apollo has no ${q.titles.slice(0, 3).join(", ")} or similar with a verified email at ${domain}`
        : `Apollo's matches at ${domain} had no verified work email`;
    return { person: null, credits, steps, reason };
  }

  private async search(
    finder: ContactFinder,
    q: { domain: string; titles: string[]; locations: string[] },
    cacheDays: number,
    runId: string | null,
  ): Promise<PersonCandidate[]> {
    const key = searchKey(q);
    const cached = await this.lookups.findSince(
      finder.provider,
      "people_search",
      key,
      new Date(this.now().getTime() - cacheDays * DAY),
    );
    if (cached) return cached.result as PersonCandidate[];
    const people = await finder.searchPeople(q);
    await this.lookups.record(
      { provider: finder.provider, kind: "people_search", key, result: people, credits: 0, runId },
      this.now(),
    );
    this.logger.debug(`People search at ${q.domain} ${where(q.locations)}: ${people.length}`);
    return people;
  }
}
