import { z } from "zod";

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, "must be an environment variable name");
const domain = z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "must be a domain");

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
