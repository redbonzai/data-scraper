/**
 * Runs a search profile end to end and prints what it found (the Phase 3 gate run).
 *
 *   npm run search:run -- "Test run (5 metros)"            # builds, then runs; project warehousejobs
 *   npm run search:run -- "My profile" --project other --no-wait-crawls
 *   node dist/cli/run-search.js "Test run (5 metros)"      # in the Docker image / on Railway
 *
 * The worker must be running: it executes the searches and the crawls. Spends search credits unless
 * SEARCH_FAKE=true. Prints searches made, results, accepted sites, cost, then sites and pages once crawled.
 */
import { NestFactory } from "@nestjs/core";
import { PrismaService } from "@core/database";
import { SearchProfilesService, SearchRunsService } from "@domains/discovery";
import { AppModule } from "../app.module.js";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const name = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--project");
  if (!name)
    throw new Error('Usage: npm run search:run -- "<profile name>" [--project <slug>] [--no-wait-crawls]');
  const project = arg("--project") ?? "warehousejobs";
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  try {
    const profiles = app.get(SearchProfilesService);
    const runs = app.get(SearchRunsService);
    const prisma = app.get(PrismaService);
    const profile = (await profiles.list(project)).find((p) => p.name === name);
    if (!profile) throw new Error(`No search profile "${name}" in ${project}`);

    const started = (await runs.start(profile.id, "manual", "cli"))!;
    console.log(`Run ${started.id}: ${started.queriesPlanned} searches planned (${profile.name})`);
    let run = started;
    let last = "";
    while (["queued", "running"].includes(run.status)) {
      await sleep(2000);
      run = await runs.get(started.id);
      const line = `  ${run.status}: ${run.queriesExecuted + run.queriesSkippedFresh}/${run.queriesPlanned} searches, ${run.hitsAccepted}/${run.hits} accepted, $${run.costUsd.toFixed(4)}`;
      if (line !== last) console.log((last = line));
      if (run.status === "queued" && Date.now() - started.createdAt.getTime() > 60_000)
        throw new Error("Still queued after a minute: is the worker running?");
    }
    console.log(`\nSearch run ${run.status}${run.error ? ` (${run.error})` : ""}`);
    console.table({
      searches: run.queriesExecuted,
      "skipped (fresh)": run.queriesSkippedFresh,
      results: run.hits,
      "accepted sites": run.hitsAccepted,
      "cost (USD)": Number(run.costUsd.toFixed(4)),
    });
    if (process.argv.includes("--no-wait-crawls") || run.hitsAccepted === 0) return;

    const domains = (
      await prisma.searchHit.findMany({
        where: { runId: run.id, decision: "accepted" },
        select: { domain: true },
        distinct: ["domain"],
      })
    ).map((h) => h.domain);
    const deadline = Date.now() + 15 * 60_000;
    console.log(`\nWaiting for ${domains.length} site crawls (polite: one request per site at a time)...`);
    for (;;) {
      const sites = await prisma.site.findMany({ where: { domain: { in: domains } } });
      const open = sites.filter((s) => s.status === "pending" || s.status === "crawling").length;
      if ((sites.length === domains.length && open === 0) || Date.now() > deadline) {
        const byStatus = Object.fromEntries(
          ["done", "blocked", "error", "pending", "crawling"].map((st) => [
            st,
            sites.filter((s) => s.status === st).length,
          ]),
        );
        const pages = await prisma.page.count({ where: { site: { domain: { in: domains } } } });
        console.log(`\nSites: ${JSON.stringify(byStatus)} · pages fetched: ${pages}`);
        console.table(
          sites
            .sort((a, b) => b.pagesFetched - a.pagesFetched)
            .slice(0, 25)
            .map((s) => ({
              domain: s.domain,
              status: s.status,
              robots: s.robotsDecision,
              pages: s.pagesFetched,
              note: (s.blockedReason ?? s.lastError ?? "").slice(0, 60),
            })),
        );
        if (open) console.log(`${open} crawl(s) still in progress; check Sites in the app.`);
        return;
      }
      await sleep(5000);
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
