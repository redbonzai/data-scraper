import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import type { EnrichmentUsage, ProviderStatus } from "@/lib/types";

export function ProvidersPage() {
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api<ProviderStatus[]>("GET", "/v1/config/providers") });
  return (
    <div className="space-y-6">
      <Card>
      <CardHeader>
        <CardTitle>Providers</CardTitle>
        <p className="mt-1 text-sm text-slate-500">
          From <code>config/providers.yaml</code>. Keys live in environment variables and are never shown; this only says whether each one is set.
        </p>
      </CardHeader>
      <CardContent>
        {providers.isPending ? (
          <LoadingState />
        ) : providers.isError ? (
          <ErrorState error={providers.error} onRetry={() => void providers.refetch()} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Category</Th>
                <Th>Provider</Th>
                <Th>Status</Th>
                <Th>API key</Th>
              </tr>
            </thead>
            <tbody>
              {providers.data.map((p) => (
                <tr key={`${p.category}:${p.name}`}>
                  <Td className="capitalize">{p.category.replace(/_/g, " ")}</Td>
                  <Td>
                    {p.name} {p.default ? <Badge tone="brand">Default</Badge> : null}
                  </Td>
                  <Td>{p.enabled ? <Badge tone="good">Enabled</Badge> : <Badge>Off</Badge>}</Td>
                  <Td>{p.keyConfigured ? <Badge tone="good">Set</Badge> : p.enabled ? <Badge tone="warn">Missing</Badge> : <Badge>Not needed</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
      </Card>
      <EnrichmentCredits />
    </div>
  );
}

/** Apollo credits spent this month against our own cap (providers.yaml), and the runs that spent them. */
function EnrichmentCredits() {
  const usage = useQuery({ queryKey: ["enrichment-usage"], queryFn: () => api<EnrichmentUsage>("GET", "/v1/enrichment/usage") });
  const u = usage.data;
  const pct = u && u.creditsPerMonth ? Math.min(100, Math.round((u.usedThisMonth / u.creditsPerMonth) * 100)) : 0;
  return (
    <Card aria-label="Apollo credits">
      <CardHeader>
        <CardTitle>Apollo credits</CardTitle>
        <p className="mt-1 text-sm text-slate-500">
          Finding hiring contacts. Searching people is free; revealing a work email costs about one credit. Lookups stop for the month at the cap in{" "}
          <code>providers.yaml</code> (<code>enrichment.providers.apollo.credits_per_month</code>).
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {usage.isPending ? (
          <LoadingState />
        ) : usage.isError ? (
          <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />
        ) : (
          <>
            {u!.usingFake ? <Badge tone="warn">Fake Apollo: no credits spent (ENRICHMENT_FAKE)</Badge> : null}
            {!u!.configured ? <p className="text-amber-800">Apollo is not set up (turned off, or its API key is missing).</p> : null}
            <p>
              <span className="text-lg font-semibold">{u!.usedThisMonth.toLocaleString()}</span> of {u!.creditsPerMonth.toLocaleString()} used this month ·{" "}
              {u!.remaining.toLocaleString()} left
            </p>
            <div className="h-2 w-full overflow-hidden rounded bg-slate-100" role="progressbar" aria-label="Credits used" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className={pct >= 90 ? "h-2 bg-amber-500" : "h-2 bg-brand-600"} style={{ width: `${pct}%` }} />
            </div>
            {u!.byRun.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Directed run</Th>
                    <Th>Credits</Th>
                  </tr>
                </thead>
                <tbody>
                  {u!.byRun.map((r) => (
                    <tr key={r.runId}>
                      <Td className="font-mono text-xs">{r.runId.slice(0, 8)}</Td>
                      <Td>{r.credits}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
