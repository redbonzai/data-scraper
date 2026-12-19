import { z } from "zod";

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, "must be an environment variable name");
const domain = z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "must be a domain");

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const stageName = z.string().min(1).max(60);

const customField = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]*$/, "must be snake_case"),
    label: z.string().max(80).optional(),
    type: z.enum(["text", "number", "date", "select", "multiselect", "url", "boolean"]),
    options: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .refine((f) => !["select", "multiselect"].includes(f.type) || (f.options?.length ?? 0) > 0, {
    message: "select and multiselect fields need options",
  });

const pipeline = z
  .object({
    name: z.string().min(1).max(120),
    card_type: z.enum(["company", "contact", "deal"]).default("company"),
    stages: z.array(stageName).min(2).max(20),
    won_stage: stageName,
    lost_stage: stageName,
    custom_fields: z.array(customField).default([]),
  })
  .strict()
  .refine((p) => new Set(p.stages).size === p.stages.length, { message: "stage names must be unique" })
  .refine((p) => p.stages.includes(p.won_stage), { message: "won_stage must be one of stages" })
  .refine((p) => p.stages.includes(p.lost_stage), { message: "lost_stage must be one of stages" })
  .refine((p) => new Set(p.custom_fields.map((f) => f.key)).size === p.custom_fields.length, {
    message: "custom field keys must be unique",
  });

const searchProfile = z
  .object({
    name: z.string().min(1).max(120),
    queries: z.array(z.string().min(2).max(200)).min(1),
    locations: z.union([
      z.object({ source: z.literal("metro_list"), list: z.string() }).strict(),
      z.object({ source: z.literal("explicit"), values: z.array(z.string().min(2)).min(1) }).strict(),
    ]),
    exclude_domains: z.array(domain).default([]),
    schedule: z.string().nullable().default(null),
    max_results_per_query: z.number().int().min(1).max(100).default(30),
    freshness_days: z.number().int().min(0).max(90).default(7),
  })
  .strict();

const httpUrl = z.url({ protocol: /^https?$/ });
const board = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "must be the board or company id from the URL");

/**
 * How a target source is read (Decision 0014). `jooble`, `greenhouse`, `lever`, `smartrecruiters`, `ashby` and
 * `workday` are published listing APIs; `jibe` and `job_pages` read the source's own public careers site through the
 * robots-aware fetcher.
 */
export const jobAdapterSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("jooble"),
      /** Only postings by these companies (exact names, ignoring Inc/LLC); empty = any company. */
      company_names: z.array(z.string().min(2)).default([]),
    })
    .strict(),
  z.object({ type: z.literal("jibe"), base_url: httpUrl }).strict(),
  z
    .object({
      type: z.literal("job_pages"),
      sitemaps: z.array(httpUrl).max(20).default([]),
      /** Pages that list jobs, for sites without a job sitemap. */
      list_pages: z.array(httpUrl).max(20).default([]),
      /** Text every job page URL contains, e.g. "/job/". */
      url_contains: z.string().min(2).max(100),
    })
    .strict(),
  z.object({ type: z.literal("greenhouse"), board }).strict(),
  z.object({ type: z.literal("lever"), board }).strict(),
  z.object({ type: z.literal("smartrecruiters"), board }).strict(),
  z.object({ type: z.literal("ashby"), board }).strict(),
  z
    .object({
      type: z.literal("workday"),
      /** e.g. acme.wd5.myworkdayjobs.com */
      host: z
        .string()
        .regex(/^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/, "must be <tenant>.wd<N>.myworkdayjobs.com"),
      tenant: board,
      /** The career site's name in the URL, e.g. "External". */
      site: board,
    })
    .strict(),
]);
export type JobAdapterConfig = z.infer<typeof jobAdapterSchema>;

const targetSource = z
  .object({
    name: z.string().min(1).max(120),
    kind: z.enum(["employer", "job_board"]),
    url: httpUrl,
    /** Omit to let the source check work it out. */
    adapter: jobAdapterSchema.optional(),
    company: z
      .object({ name: z.string().min(1), domain })
      .strict()
      .optional(),
    countries: z.array(z.string().regex(/^[A-Z]{2}$/)).default(["US"]),
    /** States or cities; empty = everywhere in `countries`. */
    locations: z.array(z.string().min(2)).default([]),
    /** Replaces directed_searches.title_keywords for this source. */
    keywords: z.array(z.string().min(2)).default([]),
    schedule: z.string().nullable().default(null),
    /** restricted = the site's terms prohibit automated collection: never read until a super admin clears it. */
    terms: z
      .object({
        status: z.enum(["unreviewed", "restricted", "allowed"]),
        url: httpUrl.nullable().default(null),
        note: z.string().max(500).nullable().default(null),
      })
      .strict()
      .default({ status: "unreviewed", url: null, note: null }),
  })
  .strict();

/** Schema for config/projects/<slug>.yaml. One file per onboarded site. */
export const projectConfigSchema = z
  .object({
    version: z.literal(1),
    project: z
      .object({
        slug: z.string().regex(/^[a-z0-9-]{2,40}$/, "must be 2-40 lowercase letters, digits or dashes"),
        name: z.string().min(1).max(120),
        enabled: z.boolean().default(true),
        connector: z.string().regex(/^[a-z0-9-]+$/),
        connector_config: z.record(z.string(), envName).default({}),
      })
      .strict(),
    segments: z.array(z.string().regex(/^[a-z_]+$/)).min(1),
    regions: z
      .array(
        z
          .object({
            code: z.string().regex(/^[A-Z]{2,6}$/),
            enabled: z.boolean(),
            personal_data: z.enum(["full", "generic_inboxes_only"]),
          })
          .strict(),
      )
      .min(1)
      .refine((r) => new Set(r.map((x) => x.code)).size === r.length, {
        message: "region codes must be unique",
      })
      .refine(
        (r) =>
          r
            .filter((x) => ["EU", "UK"].includes(x.code))
            .every((x) => x.personal_data === "generic_inboxes_only"),
        {
          message: "EU and UK must stay generic_inboxes_only until counsel signs off (Decision 0006)",
        },
      ),
    search_profiles: z.array(searchProfile).default([]),
    directed_searches: z
      .object({
        timezone: z
          .string()
          .refine(isTimeZone, { message: "must be an IANA time zone like America/Chicago" }),
        /** Calendar days that count as fresh, today included. */
        max_age_days: z.number().int().min(1).max(30),
        /** A posting is relevant when its title names one of these; empty = relevance.keywords_positive. */
        title_keywords: z.array(z.string().min(2)).max(50).default([]),
        /** A title naming one of these is never relevant, whatever else it says. */
        title_excludes: z.array(z.string().min(2)).max(50).default([]),
      })
      .strict()
      .default({ timezone: "America/Chicago", max_age_days: 7, title_keywords: [], title_excludes: [] }),
    /** Task 5.3: who to look for at an employer when a posting names no contact, most wanted first. */
    hiring_contacts: z
      .object({
        titles: z.array(z.string().min(2)).min(1).max(30),
      })
      .strict()
      .default({
        titles: [
          "recruiter",
          "talent acquisition",
          "hr manager",
          "human resources manager",
          "hr business partner",
          "staffing manager",
          "warehouse manager",
          "operations manager",
        ],
      }),
    /** Task 5.4: who outreach email comes from, and the postal address every email must carry (CAN-SPAM). */
    outreach: z
      .object({
        senders: z
          .array(z.object({ email: z.email(), name: z.string().min(1).max(80) }).strict())
          .max(10)
          .default([]),
        /** Empty until the owner fills it in; campaigns cannot be activated without it. */
        postal_address: z.string().max(300).default(""),
        /** One email per contact per this many days, across campaigns. */
        recontact_days: z.number().int().min(7).max(365).default(30),
        /** IANA time zone for campaign send windows and daily caps. */
        timezone: z
          .string()
          .refine((tz) => {
            try {
              new Intl.DateTimeFormat("en-US", { timeZone: tz });
              return true;
            } catch {
              return false;
            }
          }, "must be an IANA time zone, e.g. America/Chicago")
          .default("America/Chicago"),
      })
      .strict()
      .default({ senders: [], postal_address: "", recontact_days: 30, timezone: "America/Chicago" }),
    target_sources: z
      .array(targetSource)
      .default([])
      .refine((t) => new Set(t.map((x) => x.name)).size === t.length, {
        message: "target source names must be unique",
      }),
    relevance: z
      .object({
        keywords_positive: z.array(z.string().min(1)).min(1),
        keywords_negative: z.array(z.string().min(1)).default([]),
        min_score: z.number().min(0).max(1),
      })
      .strict(),
    enterprise_watchlist: z.array(domain).default([]),
    pipelines: z.array(pipeline).min(1),
    exports: z
      .object({
        google_sheets: z.object({ enabled: z.boolean(), default_folder_id: z.string().nullable() }).strict(),
      })
      .strict(),
  })
  .strict();

export type ProjectConfig = z.infer<typeof projectConfigSchema>;
