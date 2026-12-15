import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import type { BackfillPlan, BackfillResult } from "@/lib/types";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Brings known sites up to date without searching again: re-crawls sites whose pages were not stored (or whose
 * crawl failed) and reads stored pages that were never read. Companies fill in as the worker gets through them.
 */
export function BackfillPanel({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ["backfill-plan"], queryFn: () => api<BackfillPlan>("GET", "/v1/backfill") });
  const run = useMutation({
    mutationFn: () => api<BackfillResult>("POST", "/v1/backfill"),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["sites"] });
      void qc.invalidateQueries({ queryKey: ["companies"] });
      void qc.invalidateQueries({ queryKey: ["backfill-plan"] });
    },
  });

  const p = plan.data;
  const work = p ? p.crawl + p.read : 0;
  const storageProblem = p ? p.crawl > 0 && !p.storageEnabled : false;

  return (
    <Card aria-label="Backfill">
      <CardHeader>
        <CardTitle>Backfill sites</CardTitle>
        <p className="mt-1 text-xs text-slate-500">
          Fills in companies and contacts for sites you already found, without searching again. Sites are crawled politely (robots.txt first, one request at a time), so a large backfill can take a while.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {plan.isPending ? (
          <LoadingState label="Checking every site…" />
        ) : plan.isError ? (
          <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />
        ) : run.isSuccess ? (
          <div role="status" className="space-y-2 text-sm">
            <p className="font-medium text-green-800">
              Queued {plural(run.data.queuedCrawls, "site")} to crawl and {plural(run.data.queuedReads, "site")} to read.
            </p>
            <p className="text-slate-600">Sites update as the worker gets through them, and companies appear as each site is read. You can leave this page.</p>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <div>
                <dt className="text-slate-500">To crawl</dt>
                <dd className="text-lg font-semibold">{p!.crawl}</dd>
                <dd className="text-xs text-slate-500">no stored pages, or the last crawl failed</dd>
              </div>
              <div>
                <dt className="text-slate-500">To read</dt>
                <dd className="text-lg font-semibold">{p!.read}</dd>
                <dd className="text-xs text-slate-500">pages stored but not read yet</dd>
              </div>
              <div>
                <dt className="text-slate-500">Up to date</dt>
                <dd className="text-lg font-semibold">{p!.upToDate}</dd>
              </div>
              <div>
                <dt className="text-slate-500">In progress</dt>
                <dd className="text-lg font-semibold">{p!.inProgress}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Blocked</dt>
                <dd className="text-lg font-semibold">{p!.blocked}</dd>
                <dd className="text-xs text-slate-500">robots.txt; never crawled</dd>
              </div>
            </dl>
            {storageProblem ? (
              <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                Object storage is off, so re-crawled pages couldn't be stored or read. Set the S3_* variables, restart the API and worker, then try again.
              </p>
            ) : null}
            {run.isError ? (
              <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
                {run.error instanceof ApiError ? run.error.message : "The backfill couldn't start."}
              </p>
            ) : null}
          </>
        )}
        <div className="flex gap-2">
          {!run.isSuccess ? (
            <Button onClick={() => run.mutate()} disabled={!p || work === 0 || storageProblem || run.isPending}>
              {p && work === 0 ? "Nothing to backfill" : `Start backfill${p ? ` (${plural(work, "site")})` : ""}`}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            {run.isSuccess ? "Done" : "Cancel"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
