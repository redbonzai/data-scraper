import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

/** Process environment. Validated once at startup; an invalid environment stops the process. */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  APP_BASE_URL: z.url().default("http://localhost:5173"),
  CORS_ORIGINS: optionalString,
  CONFIG_DIR: z.string().default("./config"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  /** Key prefix for BullMQ queues; tests use their own so they never touch a running worker's jobs. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default("le"),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  SESSION_SECRET: optionalString,
  ADMIN_EMAIL_EXCEPTIONS: optionalString,
  SUPER_ADMIN_EMAILS: optionalString,
  /** Development/test only: answer searches from a built-in fake provider instead of a paid API. */
  SEARCH_FAKE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /** Development/test only: answer enrichment lookups (Apollo) from a built-in fake instead of spending credits. */
  ENRICHMENT_FAKE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /** Development/test only: a built-in fake Gmail (nothing is sent, mailboxes connect without Google). */
  GMAIL_FAKE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /**
   * 32 random bytes, base64, used to encrypt mailbox refresh tokens at rest (AES-256-GCM). Required in production
   * before a mailbox can be connected. Rotating it disconnects every mailbox (they connect again).
   */
  TOKEN_ENCRYPTION_KEY: optionalString,
  /** Optional remote headless browser (Chrome DevTools Protocol), e.g. a Browserless service, for JS-only sites. */
  BROWSER_WS_ENDPOINT: optionalString,
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n  ${issues.join("\n  ")}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    const missing = [
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "SESSION_SECRET",
      "SUPER_ADMIN_EMAILS",
    ].filter((k) => !parsed.data[k as keyof Env]);
    if (missing.length) throw new Error(`Invalid environment: required in production: ${missing.join(", ")}`);
    if (parsed.data.SEARCH_FAKE)
      throw new Error("Invalid environment: SEARCH_FAKE is not allowed in production");
    if (parsed.data.ENRICHMENT_FAKE)
      throw new Error("Invalid environment: ENRICHMENT_FAKE is not allowed in production");
    if (parsed.data.GMAIL_FAKE)
      throw new Error("Invalid environment: GMAIL_FAKE is not allowed in production");
  }
  return parsed.data;
}
