import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { parse } from "yaml";
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/configure-app";

/**
 * Contract check (CLAUDE.md, API Contract Rule): every route the API serves is in docs/api/openapi.yaml,
 * and every operation marked `x-implemented: true` is served.
 */
type Spec = { paths: Record<string, Record<string, { "x-implemented"?: boolean }>> };

function routesOf(app: NestExpressApplication): Set<string> {
  const router = app.getHttpAdapter().getInstance() as {
    router?: { stack: unknown[] };
    _router?: { stack: unknown[] };
  };
  const stack = (router.router ?? router._router)?.stack ?? [];
  const out = new Set<string>();
  for (const layer of stack as { route?: { path: string; methods: Record<string, boolean> } }[]) {
    // Skip Nest's catch-all handlers (empty or wildcard paths), which are not API operations.
    if (
      !layer.route ||
      layer.route.path === "" ||
      layer.route.path === "/api" ||
      layer.route.path.includes("*")
    )
      continue;
    for (const m of Object.keys(layer.route.methods)) {
      out.add(
        `${m.toUpperCase()} ${layer.route.path.replace(/^\/api/, "").replace(/:([A-Za-z]+)/g, "{$1}")}`,
      );
    }
  }
  return out;
}

describe("API contract", () => {
  let app: NestExpressApplication;
  const spec = parse(readFileSync(resolve(__dirname, "../../docs/api/openapi.yaml"), "utf8")) as Spec;
  const specOps = new Map<string, boolean>();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods))
      specOps.set(`${method.toUpperCase()} ${path}`, op["x-implemented"] === true);
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication<NestExpressApplication>());
    await app.init();
  });
  afterAll(async () => app.close());

  it("serves only routes that are in the spec", () => {
    const undocumented = [...routesOf(app)].filter((r) => !specOps.has(r));
    expect(undocumented).toEqual([]);
  });

  it("serves every operation marked x-implemented", () => {
    const served = routesOf(app);
    const missing = [...specOps]
      .filter(([, implemented]) => implemented)
      .map(([k]) => k)
      .filter((k) => !served.has(k));
    expect(missing).toEqual([]);
  });

  it("marks every served route x-implemented", () => {
    const unmarked = [...routesOf(app)].filter((r) => specOps.get(r) === false);
    expect(unmarked).toEqual([]);
  });
});
