import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Play, Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { describeLocations, formatDateTime, formatDuration, formatUsd } from "@/lib/format";
import type { Paginated, SearchProfile, SearchRun } from "@/lib/types";
import { useProjectPicker } from "@/lib/use-project";

const ACTIVE = new Set(["queued", "running"]);

/** Searches the profile would make and the credits it may use (Serper: 2 credits above 10 results). */
export function runEstimate(p: Pick<SearchProfile, "queries" | "locations" | "maxResultsPerQuery">) {
  const searches = p.queries.length * Math.max(1, p.locations.length);
  return { searches, credits: searches * (p.maxResultsPerQuery > 10 ? 2 : 1) };
}

export function SearchesPage() {
  const { projects, slug, setSlug } = useProjectPicker();
  if (projects.isPending) return <LoadingState />;
  if (projects.isError) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  if (!slug) return <EmptyState title="No projects loaded">Add a YAML file under config/projects/ and reload.</EmptyState>;
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Searches</h1>
        {projects.data.length > 1 ? (
          <label className="flex items-center gap-2 text-sm">
            Project
            <select value={slug} onChange={(e) => setSlug(e.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2">
              {projects.data.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <ProfilesCard slug={slug} />
      <RunsCard slug={slug} />
    </div>
  );
}

function ProfilesCard({ slug }: { slug: string }) {
  const qc = useQueryClient();
  const profiles = useQuery({
    queryKey: ["search-profiles", slug],
    queryFn: () => api<SearchProfile[]>("GET", `/v1/projects/${slug}/search-profiles`),
  });
  const [confirming, setConfirming] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: (p: SearchProfile) => api<SearchProfile>("PATCH", `/v1/search-profiles/${p.id}`, { body: { active: !p.active } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["search-profiles", slug] }),
  });
  const run = useMutation({
    mutationFn: (id: string) => api<SearchRun>("POST", `/v1/search-profiles/${id}/runs`),
    onSuccess: () => {
      setConfirming(null);
      void qc.invalidateQueries({ queryKey: ["search-runs", slug] });
    },
  });
  const error = run.error ?? toggle.error;

  return (
    <Card>
      <CardHeader className="flex items-start justify-between gap-4">
        <div>
          <CardTitle>Search profiles</CardTitle>
          <p className="mt-1 text-sm text-slate-500">
            Each run searches every query in every location, then scores the results. Accepted sites are crawled automatically.
          </p>
        </div>
        <Button asChild size="sm">
          <Link to="/searches/profiles/new" search={{ project: slug }}>
            <Plus className="h-4 w-4" aria-hidden /> New profile
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {error instanceof ApiError ? error.message : "The action failed."}
          </p>
        ) : null}
        {profiles.isPending ? (
          <LoadingState />
        ) : profiles.isError ? (
          <ErrorState error={profiles.error} onRetry={() => void profiles.refetch()} />
        ) : profiles.data.length === 0 ? (
          <EmptyState title="No search profiles">Add one here, or under search_profiles in the project YAML.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Profile</Th>
                <Th>Queries</Th>
                <Th>Locations</Th>
                <Th>Schedule</Th>
                <Th>Status</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {profiles.data.map((p) => {
                const est = runEstimate(p);
                return (
                  <tr key={p.id}>
                    <Td>
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-slate-500">
                        {p.source === "config" ? "From project YAML" : "Created in the app"} · {p.maxResultsPerQuery} results/search ·{" "}
                        {p.freshnessDays ? `skips repeats within ${p.freshnessDays}d` : "always searches"}
                      </p>
                    </Td>
                    <Td title={p.queries.join("\n")}>{p.queries.length}</Td>
                    <Td>{describeLocations(p.locationSource, p.locations.length)}</Td>
                    <Td>
                      {p.schedule ? (
                        <>
                          <span className="font-mono text-xs">{p.schedule}</span>{" "}
                          {p.scheduleActive ? (
                            <Badge tone="good" title={p.nextRunAt ? `Next: ${formatDateTime(p.nextRunAt)}` : undefined}>
                              on
                            </Badge>
                          ) : (
                            <Badge title="Schedules are off in providers.yaml, or the profile is inactive">off</Badge>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-500">On demand</span>
                      )}
                    </Td>
                    <Td>{p.active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</Td>
                    <Td className="space-x-1 text-right whitespace-nowrap">
                      {confirming === p.id ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-xs text-slate-600">
                            {est.searches} searches, up to {est.credits} credits
                          </span>
                          <Button size="sm" onClick={() => run.mutate(p.id)} disabled={run.isPending}>
                            Confirm run
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => setConfirming(p.id)} disabled={!p.active}>
                            <Play className="h-3.5 w-3.5" aria-hidden /> Run
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => toggle.mutate(p)} disabled={toggle.isPending}>
                            {p.active ? "Deactivate" : "Activate"}
                          </Button>
                          {p.source === "ui" ? (
                            <Button asChild size="sm" variant="ghost">
                              <Link to="/searches/profiles/$id" params={{ id: p.id }}>
                                Edit
                              </Link>
                            </Button>
                          ) : null}
                        </>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function RunsCard({ slug }: { slug: string }) {
  const runs = useQuery({
    queryKey: ["search-runs", slug],
    queryFn: () => api<Paginated<SearchRun>>("GET", "/v1/search-runs", { query: { projectSlug: slug, pageSize: 20 } }),
    refetchInterval: (q) => (q.state.data?.data.some((r) => ACTIVE.has(r.status)) ? 3000 : false),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent runs</CardTitle>
      </CardHeader>
      <CardContent>
        {runs.isPending ? (
          <LoadingState />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />
        ) : runs.data.data.length === 0 ? (
          <EmptyState title="No runs yet">Start one with Run on a profile above.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Started</Th>
                <Th>Profile</Th>
                <Th>Status</Th>
                <Th>Searches</Th>
                <Th>Accepted / hits</Th>
                <Th>Cost</Th>
                <Th>Duration</Th>
              </tr>
            </thead>
            <tbody>
              {runs.data.data.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">
                    <Link to="/searches/runs/$id" params={{ id: r.id }} className="text-brand-700 hover:underline">
                      {formatDateTime(r.createdAt)}
                    </Link>
                    <p className="text-xs text-slate-500">{r.trigger === "schedule" ? "Scheduled" : (r.requestedBy ?? "Manual")}</p>
                  </Td>
                  <Td>{r.profileName}</Td>
                  <Td>
                    <StatusBadge value={r.status} />
                  </Td>
                  <Td>
                    {r.queriesExecuted + r.queriesSkippedFresh} / {r.queriesPlanned}
                    {r.queriesSkippedFresh ? <span className="text-xs text-slate-500"> ({r.queriesSkippedFresh} fresh)</span> : null}
                  </Td>
                  <Td>
                    {r.hitsAccepted} / {r.hits}
                  </Td>
                  <Td>{formatUsd(r.costUsd)}</Td>
                  <Td>{formatDuration(r.startedAt, r.finishedAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
