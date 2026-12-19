import { HeadBucketCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import type { ConfigService } from "@nestjs/config";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import type { PrismaService } from "@core/database";
import { ConfigError } from "@core/error";
import { HealthController } from "@core/health/health.controller";
import { HealthService } from "@core/health/health.service";
import { LlmBudgetExceededError, LlmClient } from "@core/llm";
import { redisConnectionFromUrl } from "@core/queue";
import { StorageService } from "@core/storage";
import { createValidationPipe } from "@core/validation";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const cfg = (values: Record<string, unknown>) =>
  ({ get: (k: string) => values[k] }) as unknown as ConfigService<never, true>;

describe("redisConnectionFromUrl", () => {
  it("parses host, port, credentials, db and TLS", () => {
    expect(redisConnectionFromUrl("redis://localhost:6379")).toMatchObject({
      host: "localhost",
      port: 6379,
      maxRetriesPerRequest: null,
    });
    expect(redisConnectionFromUrl("rediss://user:p%40ss@cache.io/2")).toMatchObject({
      host: "cache.io",
      port: 6379,
      username: "user",
      password: "p@ss",
      db: 2,
      tls: {},
    });
    expect(() => redisConnectionFromUrl("http://x")).toThrow(/redis:\/\//);
  });
});

describe("StorageService", () => {
  it("is disabled without a bucket", async () => {
    const s = new StorageService(cfg({}));
    expect(s.enabled).toBe(false);
    expect(await s.ping()).toBe("disabled");
    await expect(s.put("k", "v", "text/plain")).rejects.toBeInstanceOf(ConfigError);
  });

  it("puts, reads and pings through the S3 client", async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Body: { transformToString: async () => "<html>" } })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("403"));
    const s = new StorageService(cfg({ S3_BUCKET: "b", S3_REGION: "auto" }), { send } as unknown as S3Client);
    await s.put("pages/1.html", "<html>", "text/html");
    expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
    expect(await s.getText("pages/1.html")).toBe("<html>");
    expect(await s.ping()).toBe("up");
    expect(send.mock.calls[2][0]).toBeInstanceOf(HeadBucketCommand);
    expect(await s.ping()).toBe("down");
  });

  it("builds a real client from config and rejects empty objects", async () => {
    const s = new StorageService(
      cfg({
        S3_BUCKET: "b",
        S3_REGION: "auto",
        S3_ENDPOINT: "http://localhost:9000",
        S3_ACCESS_KEY_ID: "a",
        S3_SECRET_ACCESS_KEY: "b",
        S3_FORCE_PATH_STYLE: true,
      }),
    );
    expect(s.enabled).toBe(true);
    const empty = new StorageService(cfg({ S3_BUCKET: "b" }), {
      send: jest.fn().mockResolvedValue({}),
    } as unknown as S3Client);
    await expect(empty.getText("k")).rejects.toThrow(/Empty object/);
  });

  it("checks object existence and signs short-lived read URLs", async () => {
    const notFound = Object.assign(new Error("nf"), { $metadata: { httpStatusCode: 404 } });
    const send = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(notFound)
      .mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotFound" }))
      .mockRejectedValueOnce(new Error("forbidden"));
    const s = new StorageService(cfg({ S3_BUCKET: "b" }), { send } as unknown as S3Client);
    expect(await s.exists("k")).toBe(true);
    expect(send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    expect(await s.exists("k")).toBe(false);
    expect(await s.exists("k")).toBe(false);
    await expect(s.exists("k")).rejects.toThrow("forbidden");

    const real = new StorageService(
      cfg({
        S3_BUCKET: "pages",
        S3_REGION: "auto",
        S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
        S3_ACCESS_KEY_ID: "AK",
        S3_SECRET_ACCESS_KEY: "SK",
      }),
    );
    const url = new URL(await real.signedGetUrl("pages/ab/x.html", 120));
    expect(url.hostname).toBe("pages.acct.r2.cloudflarestorage.com");
    expect(url.pathname).toBe("/pages/ab/x.html");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
    await expect(new StorageService(cfg({})).signedGetUrl("k")).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("LlmClient", () => {
  const env = { ANTHROPIC_API_KEY: "sk", EXTRACTION_MODEL: "model-x" };
  beforeEach(() => Object.assign(process.env, env));
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.EXTRACTION_MODEL;
  });

  it("calls the Anthropic Messages API and returns text and usage", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: "{}" }, { type: "tool_use" }, { type: "text" }],
          usage: { input_tokens: 10, output_tokens: 2 },
        }),
        { status: 200 },
      ),
    );
    const ledger = { spentSince: jest.fn().mockResolvedValue(1.5), record: jest.fn() };
    const llm = new LlmClient(
      makeProvidersConfig(),
      ledger,
      fetchImpl,
      () => new Date("2026-12-18T10:00:00Z"),
    );
    expect(llm.enabled).toBe(true);
    expect(await llm.complete({ system: "s", prompt: "p", maxTokens: 100, purpose: "test" })).toEqual({
      text: "{}",
      inputTokens: 10,
      outputTokens: 2,
    });
    expect(ledger.spentSince).toHaveBeenCalledWith(new Date("2026-12-01T00:00:00Z"));
    expect(ledger.record).toHaveBeenCalledWith({
      purpose: "test",
      model: "model-x",
      inputTokens: 10,
      outputTokens: 2,
      costUsd: (10 * 3 + 2 * 15) / 1e6,
    });
    expect(await llm.usage()).toEqual({ spentUsd: 1.5, budgetUsd: expect.any(Number) });
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ model: "model-x", max_tokens: 100, system: "s" });
    expect(init.headers["x-api-key"]).toBe("sk");
  });

  it("handles missing usage and HTTP errors", async () => {
    const llm = new LlmClient(
      makeProvidersConfig(),
      null,
      jest
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 200 }))
        .mockResolvedValueOnce(new Response("", { status: 429 })),
    );
    expect(await llm.complete({ system: "s", prompt: "p", maxTokens: 1, purpose: "t" })).toEqual({
      text: "",
      inputTokens: 0,
      outputTokens: 0,
    });
    await expect(llm.complete({ system: "s", prompt: "p", maxTokens: 1, purpose: "t" })).rejects.toThrow(
      /HTTP 429/,
    );
    expect(await llm.usage()).toMatchObject({ spentUsd: 0 });
  });

  it("refuses once the month's budget is spent, before calling Claude", async () => {
    const fetchImpl = jest.fn();
    const budget = makeProvidersConfig().config.llm_extraction.monthly_budget_usd;
    const llm = new LlmClient(
      makeProvidersConfig(),
      { spentSince: jest.fn().mockResolvedValue(budget), record: jest.fn() },
      fetchImpl,
    );
    await expect(
      llm.complete({ system: "s", prompt: "p", maxTokens: 1, purpose: "t" }),
    ).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses when not configured", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const llm = new LlmClient(makeProvidersConfig());
    expect(llm.enabled).toBe(false);
    await expect(
      llm.complete({ system: "s", prompt: "p", maxTokens: 1, purpose: "t" }),
    ).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("AuditService", () => {
  it("records entries (JSON-safe) and lists them newest first with filters", async () => {
    const prisma = {
      auditLog: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([
          {
            id: "1",
            actor: "a",
            action: "x",
            entityType: "T",
            entityId: null,
            before: null,
            after: { v: 1 },
            createdAt: new Date(0),
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
    } as unknown as PrismaService;
    const audit = new AuditService(prisma);
    await audit.record({
      actor: "a@b.co",
      action: "access_rule.created",
      entityType: "AccessRule",
      entityId: "r1",
      after: { at: new Date(0) },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: {
        actor: "a@b.co",
        action: "access_rule.created",
        entityType: "AccessRule",
        entityId: "r1",
        after: { at: "1970-01-01T00:00:00.000Z" },
      },
    });
    await audit.record({ actor: null, action: "x", entityType: "T", before: null });
    expect(prisma.auditLog.create).toHaveBeenLastCalledWith({
      data: { actor: null, action: "x", entityType: "T", entityId: null },
    });
    const page = await audit.list({ action: "x", entityType: "T", actor: "a" });
    expect(page.meta.total).toBe(1);
    expect(page.data[0]?.before).toBeNull();
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { action: "x", entityType: "T", actor: "a" },
        orderBy: { createdAt: "desc" },
      }),
    );
    await audit.list({});
    expect(prisma.auditLog.count).toHaveBeenLastCalledWith({ where: {} });
  });
});

describe("HealthService and controller", () => {
  function setup(opts: { db?: boolean; ping?: string | Error; storage?: "up" | "down" | "disabled" }) {
    const prisma = {
      $queryRaw:
        opts.db === false ? jest.fn().mockRejectedValue(new Error("down")) : jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const storage = {
      ping: jest.fn().mockResolvedValue(opts.storage ?? "disabled"),
    } as unknown as StorageService;
    const ping =
      opts.ping instanceof Error
        ? jest.fn().mockRejectedValue(opts.ping)
        : jest.fn().mockResolvedValue(opts.ping ?? "PONG");
    const queue = { client: Promise.resolve({ ping }) } as unknown as Queue;
    return new HealthService(prisma, storage, queue);
  }

  it("is ok when database and redis are up and storage is not down", async () => {
    expect(await setup({}).check()).toMatchObject({
      status: "ok",
      checks: { database: "up", redis: "up", storage: "disabled" },
    });
  });

  it("is degraded when any dependency is down", async () => {
    expect((await setup({ db: false }).check()).checks.database).toBe("down");
    expect((await setup({ ping: new Error("x") }).check()).status).toBe("degraded");
    expect((await setup({ ping: "NOPE" }).check()).checks.redis).toBe("down");
    expect((await setup({ storage: "down" }).check()).status).toBe("degraded");
  });

  it("times out a hanging redis ping", async () => {
    jest.useFakeTimers();
    const hang = new HealthService(
      { $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService,
      { ping: async () => "disabled" } as unknown as StorageService,
      { client: Promise.resolve({ ping: () => new Promise(() => undefined) }) } as unknown as Queue,
    );
    const p = hang.check();
    await jest.advanceTimersByTimeAsync(2500);
    expect((await p).checks.redis).toBe("down");
    jest.useRealTimers();
  });

  it("controller returns 200 or 503", async () => {
    const res = { status: jest.fn() };
    await new HealthController(setup({})).get(res as never);
    expect(res.status).toHaveBeenCalledWith(200);
    await new HealthController(setup({ db: false })).get(res as never);
    expect(res.status).toHaveBeenLastCalledWith(503);
  });
});

describe("createValidationPipe", () => {
  it("whitelists and transforms", () => {
    const pipe = createValidationPipe() as unknown as {
      validatorOptions: Record<string, unknown>;
      isTransformEnabled: boolean;
    };
    expect(pipe.validatorOptions).toMatchObject({ whitelist: true, forbidNonWhitelisted: true });
    expect(pipe.isTransformEnabled).toBe(true);
  });
});
