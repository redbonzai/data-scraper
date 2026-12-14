/**
 * Bounded-context boundaries (CLAUDE.md, Architecture; docs/agent/standards/common/modules.md).
 * `npm run depcruise` runs in CI; any violation fails the build.
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "core-must-not-import-domains",
      severity: "error",
      comment: "src/core is infrastructure and never depends on a bounded context.",
      from: { path: "^src/core/" },
      to: { path: "^src/domains/" },
    },
    {
      name: "no-cross-context-internals",
      severity: "error",
      comment: "Import another context only through its barrel (src/domains/<context>/index.ts).",
      from: { path: "^src/domains/([^/]+)/" },
      to: { path: "^src/domains/([^/]+)/.+", pathNot: ["^src/domains/$1/", "^src/domains/[^/]+/index\\.ts$"] },
    },
    {
      name: "no-legacy-imports",
      severity: "error",
      comment: "legacy/ is reference only.",
      from: { path: "^src/" },
      to: { path: "^legacy/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true, pathNot: "^src/generated/" },
    },
    {
      name: "prisma-only-in-infrastructure",
      severity: "error",
      comment: "Generated Prisma types stay in core/database and each context's infrastructure/ folder.",
      from: { path: "^src/domains/[^/]+/", pathNot: "^src/domains/[^/]+/infrastructure/" },
      to: { path: "^src/generated/prisma" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^src/generated/" },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "require", "node", "default"], extensions: [".ts", ".js"] },
  },
};
