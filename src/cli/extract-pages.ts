/**
 * Extracts findings from pages that were crawled before extraction existed, or after the extractor changed.
 *
 *   npm run extract:pages                 # every site; pages already extracted by this version are skipped
 *   npm run extract:pages -- --force      # re-extract everything
 *   npm run extract:pages -- --site <id>  # one site
 *   node dist/cli/extract-pages.js        # in the Docker image / on Railway
 *
 * Reads stored HTML only (no fetching). Each page emits FindingsExtracted, so the worker refreshes companies.
 */
import { NestFactory } from "@nestjs/core";
import { SitesService } from "@domains/crawling";
import { ExtractionService } from "@domains/extraction";
import { AppModule } from "../app.module.js";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const force = process.argv.includes("--force");
  const only = arg("--site");
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  try {
    const sites = app.get(SitesService);
    const extraction = app.get(ExtractionService);
    const ids: string[] = [];
    if (only) ids.push(only);
    else
      for (let page = 1; ; page++) {
        const res = await sites.list({}, page, 100);
        ids.push(...res.data.map((s) => s.id));
        if (page >= res.meta.totalPages) break;
      }
    let findings = 0;
    const statuses: Record<string, number> = {};
    for (const [i, id] of ids.entries()) {
      const r = await extraction.extractSite(id, { force });
      findings += r.findings.length;
      for (const p of r.pages) statuses[p.status] = (statuses[p.status] ?? 0) + 1;
      if ((i + 1) % 10 === 0 || i === ids.length - 1) console.log(`  ${i + 1}/${ids.length} sites`);
    }
    console.log(`\nSites: ${ids.length} · findings: ${findings} · pages: ${JSON.stringify(statuses)}`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
