import { z } from "zod";

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, "must be an environment variable name");

const domain = z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "must be a lowercase domain like example.com");

const searchProvider = z
  .object({
    enabled: z.boolean(),
    api_key_env: envName,
    max_qps: z.number().positive(),
    monthly_budget_usd: z.number().nonnegative(),
    /** Price of one provider credit/request in USD, used for cost tracking and the budget cap. */
    cost_per_credit_usd: z.number().nonnegative(),
  })
  .strict();

const enrichmentProvider = z
  .object({ enabled: z.boolean(), api_key_env: envName, credits_per_month: z.number().int().nonnegative() })
  .strict();

/** Schema for config/providers.yaml. */
export const providersConfigSchema = z
  .object({
    version: z.literal(1),
    search: z
      .object({
        default: z.string(),
        /** Tried in order when the default provider fails (and has an API key). */
        fallbacks: z.array(z.string()).default([]),
        providers: z.record(z.string(), searchProvider),
      })
      .strict()
      .refine((s) => s.default in s.providers, {
        message: "search.default must name a provider in search.providers",
      })
      .refine((s) => s.providers[s.default]?.enabled === true, {
        message: "search.default provider must be enabled",
      })
      .refine((s) => s.fallbacks.every((f) => f in s.providers && f !== s.default), {
        message: "search.fallbacks must name other providers in search.providers",
      }),
    discovery: z
      .object({
        /** Job boards, directories and social sites: their hits are recorded as "listing" and never crawled. */
        listing_domains: z.array(domain),
        /** Safety cap on (query × location) calls in a single run. */
        max_queries_per_run: z.number().int().min(1).max(10_000),
        /** Master switch for cron schedules on search profiles. Off = profiles only run when started by hand. */
        schedules_enabled: z.boolean(),
        /** Pages one directed search may fetch from a source's site; the next run continues where it stopped. */
        max_pages_per_directed_run: z.number().int().min(5).max(2000),
      })
      .strict(),
    job_feeds: z
      .object({
        jooble: z
          .object({
            enabled: z.boolean(),
            api_key_env: envName,
            /** Jooble's own limit (100 on the free plan, reset at midnight UTC). */
            max_requests_per_day: z.number().int().min(1),
            max_requests_per_run: z.number().int().min(1),
          })
          .strict(),
      })
      .strict(),
    enrichment: z
      .object({
        providers: z.record(z.string(), enrichmentProvider),
        email_verification: z.object({ provider: z.string().nullable(), enabled: z.boolean() }).strict(),
        /** Task 5.3: finding who is hiring for a posting when neither the posting nor the company's site says. */
        hiring_contacts: z
          .object({
            provider: z.string(),
            cache_days: z.number().int().min(1).max(365),
            max_reveals_per_posting: z.number().int().min(0).max(5),
          })
          .strict()
          .default({ provider: "apollo", cache_days: 30, max_reveals_per_posting: 2 }),
        /**
         * Credits each paid action costs, as the provider publishes them (Decision 0018). Shown to the admin before
         * they confirm a spend; update when the provider changes its prices.
         */
        credit_prices: z
          .object({
            email_reveal: z.number().int().min(0).max(100),
            phone_reveal: z.number().int().min(0).max(100),
            organization_lookup: z.number().int().min(0).max(100),
            organization_jobs_page: z.number().int().min(0).max(100),
          })
          .strict()
          .default({ email_reveal: 1, phone_reveal: 8, organization_lookup: 1, organization_jobs_page: 1 }),
      })
      .strict(),
    llm_extraction: z
      .object({
        enabled: z.boolean(),
        provider: z.enum(["anthropic"]),
        model_env: envName,
        api_key_env: envName,
        max_pages_per_company: z.number().int().min(1).max(20),
        monthly_budget_usd: z.number().nonnegative(),
        /** List prices of the configured model, used to estimate spend against monthly_budget_usd. */
        usd_per_million_input_tokens: z.number().nonnegative().default(3),
        usd_per_million_output_tokens: z.number().nonnegative().default(15),
        timeout_ms: z.number().int().min(1000).max(120_000).default(30_000),
      })
      .strict(),
    outreach: z
      .object({
        mailchimp: z
          .object({
            enabled: z.boolean(),
            api_key_env: envName,
            server_prefix_env: envName,
            opted_in_only: z.literal(true, { message: "must be true (Decision 0007)" }),
          })
          .strict(),
        cold_email: z
          .object({
            provider: z.string().nullable(),
            enabled: z.boolean(),
            sending_domain: z.string().nullable(),
          })
          .strict(),
        /** One-to-one sending through each sender's own Gmail mailbox (Task 5.5, Decision 0016). */
        gmail: z
          .object({
            enabled: z.boolean(),
            per_mailbox_daily_cap: z.number().int().min(1).max(2000),
            min_seconds_between_sends: z.number().int().min(10).max(3600),
            sync_every_minutes: z.number().int().min(1).max(60),
            bounce_pause_rate: z.number().min(0.01).max(0.5),
            bounce_pause_min_sent: z.number().int().min(5).max(1000),
            /** Local hour (project time zone) after which each sender gets the day's summary. */
            daily_summary_hour: z.number().int().min(0).max(23).default(17),
          })
          .strict()
          .default({
            enabled: false,
            per_mailbox_daily_cap: 400,
            min_seconds_between_sends: 60,
            sync_every_minutes: 5,
            bounce_pause_rate: 0.05,
            bounce_pause_min_sent: 20,
            daily_summary_hour: 17,
          }),
        /** Automatic mode (Task 5.6): drafts and sends without approval once a campaign has earned it. */
        automatic: z
          .object({
            /** Emails a person approved and sent before a super admin may switch a campaign to automatic. */
            min_approved_sends: z.number().int().min(1).max(1000),
            /** How often automatic campaigns draft new fresh postings. */
            draft_every_minutes: z.number().int().min(10).max(1440),
          })
          .strict()
          .default({ min_approved_sends: 25, draft_every_minutes: 30 }),
      })
      .strict(),
    google: z
      .object({
        oauth_client_id_env: envName,
        oauth_client_secret_env: envName,
        sheets_service_account_env: envName,
      })
      .strict(),
    auth: z
      .object({
        allowed_domains: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "must be a domain")),
        allowed_emails_env: envName,
        super_admins_env: envName,
        session_idle_hours: z.number().positive().max(72),
        session_absolute_days: z.number().positive().max(30),
      })
      .strict(),
    crawler: z
      .object({
        respect_robots_txt: z.literal(true, { message: "must be true (Decision 0005)" }),
        user_agent: z.string().min(10).includes("LeadEngineBot"),
        per_domain_concurrency: z.number().int().min(1).max(4),
        min_delay_ms: z.number().int().min(500),
        page_timeout_ms: z.number().int().min(1000).max(120000),
        max_response_bytes: z.number().int().min(10000).max(50_000_000),
        render_js: z.enum(["auto", "never", "always"]),
        /** Pages fetched per site: the home page plus the best contact/about/careers/team/locations links. */
        max_pages_per_site: z.number().int().min(1).max(20),
        /** A site crawled more recently than this is not crawled again when a new hit points at it. */
        recrawl_after_days: z.number().int().min(1).max(365),
        /** Sites crawled in parallel by one worker (each site is still fetched one request at a time). */
        site_concurrency: z.number().int().min(1).max(16),
        /** Retries for a site that answers 429/503 or times out, with exponential backoff from backoff_base_ms. */
        max_retries: z.number().int().min(0).max(10),
        backoff_base_ms: z.number().int().min(1000),
        /**
         * Task 5.7a: after a site is crawled, its jobs are read from the careers page, the job pages it links to and
         * any job board its careers links point at (robots.txt permitting).
         */
        company_jobs: z
          .object({
            enabled: z.boolean(),
            /** Job pages on the company's own site opened per read (each is one polite request). */
            max_job_pages: z.number().int().min(0).max(200),
            /** Requests per job board per read (a page of results each). */
            max_board_requests: z.number().int().min(1).max(100),
            /** Job boards on other sites read per company (any board its careers links point at). */
            max_boards: z.number().int().min(0).max(20).default(5),
            /** Sites read in parallel by one worker. */
            concurrency: z.number().int().min(1).max(8),
          })
          .strict()
          .default({
            enabled: true,
            max_job_pages: 25,
            max_board_requests: 10,
            max_boards: 5,
            concurrency: 2,
          }),
      })
      .strict(),
  })
  .strict();

export type ProvidersConfig = z.infer<typeof providersConfigSchema>;
