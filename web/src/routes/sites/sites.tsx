import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { Paginated, Site } from "@/lib/types";
import { BackfillPanel } from "./backfill-panel";

export function SitesPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [robots, setRobots] = useState("");
  const [page, setPage] = useState(1);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const sites = useQuery({
    queryKey: ["sites", q, status, robots, page],
    queryFn: () =>
      api<Paginated<Site>>("GET", "/v1/sites", {
        query: { q: q || undefined, status: status || undefined, robotsDecision: robots || undefined, page, pageSize: 50 },
      }),
    refetchInterval: (query) => (query.state.data?.data.some((s) => s.status === "crawling" || s.status === "pending") ? 5000 : false),
  });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Sites</h1>
          <p className="text-sm text-slate-500">Websites found by searches. Each is crawled politely: robots.txt first, then a handful of key pages.</p>
        </div>
        {!backfillOpen ? (
          <Button variant="secondary" onClick={() => setBackfillOpen(true)}>
            Backfill
          </Button>
        ) : null}
      </div>
      {backfillOpen ? <BackfillPanel onClose={() => setBackfillOpen(false)} /> : null}
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="flex flex-wrap gap-3">
            <input aria-label="Search domains" placeholder="Search domains" value={q} onChange={(e) => reset(setQ)(e.target.value)} className="h-9 w-64 rounded-md border border-slate-300 px-2 text-sm" />
            <select aria-label="Status" value={status} onChange={(e) => reset(setStatus)(e.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
              <option value="">Any status</option>
              {["pending", "crawling", "done", "blocked", "error"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select aria-label="robots.txt" value={robots} onChange={(e) => reset(setRobots)(e.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm">
              <option value="">Any robots.txt</option>
              <option value="allowed">allowed</option>
              <option value="partially_disallowed">partly disallowed</option>
              <option value="disallowed">disallowed</option>
              <option value="unknown">unknown</option>
            </select>
          </div>
          {sites.isPending ? (
            <LoadingState />
          ) : sites.isError ? (
            <ErrorState error={sites.error} onRetry={() => void sites.refetch()} />
          ) : sites.data.data.length === 0 ? (
            <EmptyState title="No sites yet">Sites appear here when a search run accepts them.</EmptyState>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Site</Th>
                    <Th>Status</Th>
                    <Th>robots.txt</Th>
                    <Th>Pages</Th>
                    <Th>Last crawled</Th>
                    <Th>Note</Th>
                  </tr>
                </thead>
                <tbody>
                  {sites.data.data.map((s) => (
                    <tr key={s.id}>
                      <Td>
                        <Link to="/sites/$id" params={{ id: s.id }} className="font-medium text-brand-700 hover:underline">
                          {s.domain}
                        </Link>
                        <p className="text-xs text-slate-500">{s.projects.join(", ")}</p>
                      </Td>
                      <Td>
                        <StatusBadge value={s.status} />
                      </Td>
                      <Td>
                        <StatusBadge value={s.robotsDecision} />
                      </Td>
                      <Td>{s.pagesFetched}</Td>
                      <Td className="whitespace-nowrap">{formatDateTime(s.lastCrawledAt)}</Td>
                      <Td className="max-w-xs text-xs text-slate-600">{s.blockedReason ?? s.lastError ?? ""}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={sites.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
