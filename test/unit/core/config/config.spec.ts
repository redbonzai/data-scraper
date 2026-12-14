import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError } from "@core/error";
import { loadYamlFile, parseYaml, providersConfigSchema, validateEnv } from "@core/config";
import { makeProvidersConfig, PROVIDERS_YAML_PATH } from "@test/helpers/providers-config";

describe("validateEnv", () => {
  const base = { DATABASE_URL: "postgresql://x" };

  it("applies defaults and normalizes blanks", () => {
    const env = validateEnv({ ...base, S3_BUCKET: "  ", S3_FORCE_PATH_STYLE: "true", PORT: "4000" });
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.S3_BUCKET).toBeUndefined();
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.REDIS_URL).toBe("redis://localhost:6379");
  });

  it("fails closed on invalid values", () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...base, NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("requires auth settings in production", () => {
    expect(() => validateEnv({ ...base, NODE_ENV: "production" })).toThrow(
      /GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, SUPER_ADMIN_EMAILS/,
    );
    const ok = validateEnv({
      ...base,
      NODE_ENV: "production",
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "s",
      SESSION_SECRET: "x".repeat(32),
      SUPER_ADMIN_EMAILS: "a@b.co",
    });
    expect(ok.NODE_ENV).toBe("production");
  });
});

describe("providers.yaml", () => {
  it("the committed file validates", async () => {
    const loaded = await loadYamlFile(PROVIDERS_YAML_PATH, providersConfigSchema);
    expect(loaded.value.search.default).toBe("serper");
    expect(loaded.value.crawler.respect_robots_txt).toBe(true);
    expect(loaded.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects turning robots.txt off, Mailchimp for non-opted-in contacts, and unknown keys", () => {
    const text = readFileSync(PROVIDERS_YAML_PATH, "utf8")
      .replace("respect_robots_txt: true", "respect_robots_txt: false")
      .replace("opted_in_only: true", "opted_in_only: false")
      .replace("version: 1", "version: 1\nsurprise: 1");
    try {
      parseYaml(text, providersConfigSchema, "providers.yaml");
      fail("expected ConfigError");
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const issues = (err as ConfigError).issues.join("\n");
      expect(issues).toMatch(/crawler.respect_robots_txt: must be true \(Decision 0005\)/);
      expect(issues).toMatch(/opted_in_only: must be true \(Decision 0007\)/);
      expect(issues).toMatch(/surprise/);
    }
  });

  it("requires the default search provider to exist and be enabled", () => {
    const base = readFileSync(PROVIDERS_YAML_PATH, "utf8");
    expect(() =>
      parseYaml(base.replace("default: serper", "default: bing"), providersConfigSchema, "p"),
    ).toThrow(ConfigError);
    expect(() =>
      parseYaml(
        base.replace("serper:  { enabled: true", "serper:  { enabled: false"),
        providersConfigSchema,
        "p",
      ),
    ).toThrow(/must be enabled/);
  });
});

describe("yaml loader", () => {
  it("reports invalid YAML and unreadable files as ConfigError", async () => {
    expect(() => parseYaml("a: [unclosed", providersConfigSchema, "x.yaml")).toThrow(/x.yaml: invalid YAML/);
    await expect(loadYamlFile("/nope/missing.yaml", providersConfigSchema)).rejects.toThrow(
      /cannot read file/,
    );
    const dir = mkdtempSync(join(tmpdir(), "le-"));
    writeFileSync(join(dir, "p.yaml"), "[]");
    await expect(loadYamlFile(join(dir, "p.yaml"), providersConfigSchema)).rejects.toThrow(/\(root\)/);
  });
});

describe("ProvidersConfigService", () => {
  it("reports provider status without exposing secrets", () => {
    const svc = makeProvidersConfig();
    const status = svc.status({
      SERPER_API_KEY: "k",
      ANTHROPIC_API_KEY: " ",
      GOOGLE_CLIENT_ID: "a",
      GOOGLE_CLIENT_SECRET: "b",
    });
    expect(status.find((s) => s.name === "serper")).toEqual({
      category: "search",
      name: "serper",
      enabled: true,
      default: true,
      keyConfigured: true,
    });
    expect(status.find((s) => s.name === "brave")?.keyConfigured).toBe(false);
    expect(status.find((s) => s.category === "llm")?.keyConfigured).toBe(false);
    expect(status.find((s) => s.category === "google")?.keyConfigured).toBe(true);
    expect(status.find((s) => s.name === "mailchimp")?.enabled).toBe(false);
    expect(status.some((s) => s.category === "enrichment")).toBe(true);
    expect(JSON.stringify(status)).not.toContain('"k"');
    expect(svc.hash).toHaveLength(64);
    expect(svc.secret("NOT_SET_ANYWHERE_123")).toBeUndefined();
  });
});
