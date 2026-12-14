import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { api } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { Paginated, Project, ProjectConfigVersion } from "@/lib/types";

export function ProjectDetailPage({ slug }: { slug: string }) {
  const project = useQuery({ queryKey: ["projects", slug], queryFn: () => api<Project>("GET", `/v1/projects/${slug}`) });
  const config = useQuery({ queryKey: ["projects", slug, "config"], queryFn: () => api<ProjectConfigVersion>("GET", `/v1/projects/${slug}/config`) });
  const [page, setPage] = useState(1);
  const versions = useQuery({
    queryKey: ["projects", slug, "versions", page],
    queryFn: () => api<Paginated<ProjectConfigVersion>>("GET", `/v1/projects/${slug}/config/versions`, { query: { page, pageSize: 10 } }),
  });
  const [open, setOpen] = useState<number | null>(null);

  if (project.isPending) return <LoadingState />;
  if (project.isError) return <ErrorState error={project.error} onRetry={() => void project.refetch()} />;
  const p = project.data;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/settings/projects" className="text-sm text-slate-500 hover:underline">
          ← All projects
        </Link>
        <h2 className="mt-1 text-xl font-semibold">{p.name}</h2>
        <p className="text-sm text-slate-500">
          <span className="font-mono">{p.slug}</span> · connector {p.connector} · config v{p.configVersion}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Regions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {p.regions.map((r) => (
            <Badge key={r.code} tone={r.enabled ? (r.personalData === "full" ? "good" : "warn") : "neutral"}>
              {r.code}
              {r.enabled ? (r.personalData === "full" ? "" : " · company data only") : " · off"}
            </Badge>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Active configuration</CardTitle>
        </CardHeader>
        <CardContent>
          {config.isPending ? (
            <LoadingState />
          ) : config.isError ? (
            <ErrorState error={config.error} onRetry={() => void config.refetch()} />
          ) : (
            <pre aria-label="Active YAML" className="max-h-[32rem] overflow-auto rounded-md bg-slate-900 p-4 text-xs text-slate-100">
              {config.data.yaml}
            </pre>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Version history</CardTitle>
        </CardHeader>
        <CardContent>
          {versions.isPending ? (
            <LoadingState />
          ) : versions.isError ? (
            <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
          ) : (
            <>
              <ul className="divide-y divide-slate-100">
                {versions.data.data.map((v) => (
                  <li key={v.version} className="py-2">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between text-left text-sm"
                      onClick={() => setOpen(open === v.version ? null : v.version)}
                      aria-expanded={open === v.version}
                    >
                      <span className="font-medium">v{v.version}</span>
                      <span className="text-slate-500">{formatDateTime(v.loadedAt)}</span>
                    </button>
                    {open === v.version ? (
                      v.diff ? (
                        <pre className="mt-2 overflow-auto rounded-md bg-slate-50 p-3 text-xs">
                          {v.diff.split("\n").map((line, i) => (
                            <span
                              key={i}
                              className={line.startsWith("+") && !line.startsWith("+++") ? "block text-green-700" : line.startsWith("-") && !line.startsWith("---") ? "block text-red-700" : "block"}
                            >
                              {line}
                            </span>
                          ))}
                        </pre>
                      ) : (
                        <p className="mt-2 text-sm text-slate-500">First version: no earlier file to compare with.</p>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
              <Pager meta={versions.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
