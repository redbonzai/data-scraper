import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { formatDateTime, formatDuration, formatUsd } from "@/lib/format";
import type { HitDecision, Paginated, SearchHit, SearchRun } from "@/lib/types";
import { cn } from "@/lib/utils";

const FILTERS: { value: HitDecision | null; label: string }[] = [
  { value: "accepted", label: "Accepted" },
  { value: null, label: "All" },
  { value: "below_threshold", label: "Below threshold" },
  { value: "listing", label: "Job boards & directories" },
  { value: "excluded", label: "Excluded" },
  { value: "duplicate", label: "Duplicates" },
];

export function RunDetailPage({ id }: { id: string }) {
  const run = useQuery({
    queryKey: ["search-run", id],
    queryFn: () => api<SearchRun>("GET", `/v1/search-runs/${id}`),
    refetchInterval: (q) => (q.state.data && ["queued", "running"].includes(q.state.data.status) ? 2000 : false),
  });
  const [decision, setDecision] = useState<HitDecision | null>("accepted");
  const [page, setPage] = useState(1);
  const hits = useQuery({
    queryKey: ["search-hits", id, decision, page, run.data?.hits],
    queryFn: () =>
      api<Paginated<SearchHit>>("GET", `/v1/search-runs/${id}/hits`, {
        query: { decision: decision ?? undefined, page, pageSize: 50 },
      }),
    enabled: run.isSuccess,
  });

  if (run.isPending) return <LoadingState />;
  if (run.isError) return <ErrorState error={run.error} onRetry={() => void run.refetch()} />;
  const r = run.data;
  const done = r.queriesExecuted + r.queriesSkippedFresh;
  const pct = r.queriesPlanned ? Math.round((done / r.queriesPlanned) * 100) : 0;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/searches" className="text-sm text-slate-500 hover:underline">
          ← Searches
        </Link>
        <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold">
          {r.profileName} <StatusBadge value={r.status} />
        </h1>
        <p className="text-sm text-slate-500">
          {r.trigger === "schedule" ? "Scheduled run" : `Started by ${r.requestedBy ?? "an admin"}`} · {formatDateTime(r.createdAt)} ·{" "}
          {formatDuration(r.startedAt, r.finishedAt)}
        </p>
      </div>

      <Card>
        <CardContent className="space-y-3 py-5">
          <div aria-label="Progress" className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
            <Stat label="Searches" value={`${done} / ${r.queriesPlanned}`} />
            <Stat label="Skipped (fresh)" value={String(r.queriesSkippedFresh)} />
            <Stat label="Results" value={String(r.hits)} />
            <Stat label="Accepted sites" value={String(r.hitsAccepted)} />
            <Stat label="Cost" value={formatUsd(r.costUsd)} />
          </dl>
          {r.error ? (
            <p role="alert" className={cn("rounded-md p-3 text-sm", r.status === "completed" ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800")}>
              {r.error}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Results</CardTitle>
          <div role="tablist" aria-label="Filter results" className="mt-3 flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.label}
                role="tab"
                aria-selected={decision === f.value}
                onClick={() => {
                  setDecision(f.value);
                  setPage(1);
                }}
                className={cn(
                  "rounded-full px-3 py-1 text-sm",
                  decision === f.value ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {hits.isPending ? (
            <LoadingState />
          ) : hits.isError ? (
            <ErrorState error={hits.error} onRetry={() => void hits.refetch()} />
          ) : hits.data.data.length === 0 ? (
            <EmptyState title="No results here" />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Result</Th>
                    <Th>Search</Th>
                    <Th>Score</Th>
                    <Th>Decision</Th>
                  </tr>
                </thead>
                <tbody>
                  {hits.data.data.map((h) => (
                    <tr key={h.id}>
                      <Td className="max-w-md">
                        <a href={h.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
                          {h.title ?? h.url} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                        </a>
                        <p className="text-xs text-slate-500">{h.domain}</p>
                        {h.snippet ? <p className="mt-1 line-clamp-2 text-xs text-slate-600">{h.snippet}</p> : null}
                      </Td>
                      <Td className="text-xs">
                        {h.query}
                        <p className="text-slate-500">
                          {h.location ?? "Any location"} · #{h.rank}
                        </p>
                      </Td>
                      <Td>{h.score.toFixed(2)}</Td>
                      <Td>
                        <StatusBadge value={h.decision} />
                        {h.reasons.length ? <p className="mt-1 text-xs text-slate-500">{h.reasons.join(", ")}</p> : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={hits.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}
