import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { api } from "@/lib/api-client";
import type { Health } from "@/lib/types";

const tone = (v: string | undefined) => (v === "up" ? "good" : v === "disabled" ? "neutral" : "bad");

export function DashboardPage() {
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("GET", "/health") });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <Card>
        <CardHeader>
          <CardTitle>System status</CardTitle>
        </CardHeader>
        <CardContent>
          {health.isPending ? (
            <LoadingState />
          ) : health.isError ? (
            <ErrorState error={health.error} onRetry={() => void health.refetch()} />
          ) : (
            <dl className="grid grid-cols-3 gap-4 text-sm">
              {(["database", "redis", "storage"] as const).map((k) => (
                <div key={k}>
                  <dt className="text-slate-500 capitalize">{k}</dt>
                  <dd>
                    <Badge tone={tone(health.data.checks[k])}>{health.data.checks[k] ?? "unknown"}</Badge>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </CardContent>
      </Card>
      <p className="text-sm text-slate-500">
        Searches, sites, companies and pipeline figures appear here from Phase 5 (see docs/plan.md).
      </p>
    </div>
  );
}
