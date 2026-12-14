import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { Page, Paginated, Site } from "@/lib/types";
import { SiteFindingsCard } from "./site-findings";

export function SiteDetailPage({ id }: { id: string }) {
  const site = useQuery({
    queryKey: ["site", id],
    queryFn: () => api<Site>("GET", `/v1/sites/${id}`),
    refetchInterval: (q) => (q.state.data && ["pending", "crawling"].includes(q.state.data.status) ? 3000 : false),
  });
  const [page, setPage] = useState(1);
  const pages = useQuery({
    queryKey: ["site-pages", id, page, site.data?.pagesFetched],
    queryFn: () => api<Paginated<Page>>("GET", `/v1/sites/${id}/pages`, { query: { page, pageSize: 50 } }),
    enabled: site.isSuccess,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const openHtml = useMutation({
    mutationFn: (pageId: string) => api<Page>("GET", `/v1/pages/${pageId}`),
    onSuccess: (p) => {
      if (p.rawHtmlUrl) {
        setNotice(null);
        window.open(p.rawHtmlUrl, "_blank", "noopener,noreferrer");
      } else setNotice("Page copies aren't stored on this server (S3_BUCKET is not set).");
    },
    onError: (err) => setNotice(err instanceof ApiError ? err.message : "Couldn't open the stored page."),
  });

  if (site.isPending) return <LoadingState />;
  if (site.isError) return <ErrorState error={site.error} onRetry={() => void site.refetch()} />;
  const s = site.data;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/sites" className="text-sm text-slate-500 hover:underline">
          ← Sites
        </Link>
        <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold">
          <a href={`https://${s.domain}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
            {s.domain} <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
          <StatusBadge value={s.status} />
        </h1>
      </div>
      <Card>
        <CardContent className="py-5">
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
            <div>
              <dt className="text-slate-500">robots.txt</dt>
              <dd>
                <StatusBadge value={s.robotsDecision} />
                {s.crawlDelaySeconds ? <span className="ml-2 text-xs text-slate-500">crawl delay {s.crawlDelaySeconds}s</span> : null}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Pages</dt>
              <dd>{s.pagesFetched}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Last crawled</dt>
              <dd>{formatDateTime(s.lastCrawledAt)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Found for</dt>
              <dd>{s.projects.join(", ") || "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Company</dt>
              <dd>
                {s.companyId ? (
                  <Link to="/companies/$id" params={{ id: s.companyId }} className="text-brand-700 hover:underline">
                    Open company
                  </Link>
                ) : (
                  "Not built yet"
                )}
              </dd>
            </div>
          </dl>
          {s.blockedReason || s.lastError ? (
            <p role="status" className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              {s.blockedReason ?? s.lastError}
            </p>
          ) : null}
        </CardContent>
      </Card>
      <SiteFindingsCard siteId={s.id} />
      <Card>
        <CardHeader>
          <CardTitle>Fetched pages</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {notice ? (
            <p role="alert" className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
              {notice}
            </p>
          ) : null}
          {pages.isPending ? (
            <LoadingState />
          ) : pages.isError ? (
            <ErrorState error={pages.error} onRetry={() => void pages.refetch()} />
          ) : pages.data.data.length === 0 ? (
            <EmptyState title="No pages fetched" />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Page</Th>
                    <Th>Type</Th>
                    <Th>Size</Th>
                    <Th>Fetched</Th>
                    <Th className="text-right">Stored copy</Th>
                  </tr>
                </thead>
                <tbody>
                  {pages.data.data.map((p) => (
                    <tr key={p.id}>
                      <Td className="max-w-md">
                        <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">
                          {p.title ?? new URL(p.url).pathname}
                        </a>
                        <p className="truncate text-xs text-slate-500">{p.url}</p>
                      </Td>
                      <Td>
                        {p.pageType} {p.rendered ? <Badge tone="brand">rendered</Badge> : null}
                      </Td>
                      <Td>{formatBytes(p.bytes)}</Td>
                      <Td className="whitespace-nowrap">{formatDateTime(p.fetchedAt)}</Td>
                      <Td className="text-right">
                        <Button size="sm" variant="ghost" onClick={() => openHtml.mutate(p.id)} disabled={openHtml.isPending}>
                          View HTML
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={pages.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
