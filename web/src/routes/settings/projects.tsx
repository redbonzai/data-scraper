import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Project, ReloadResult } from "@/lib/types";

export function ProjectsPage() {
  const { user } = useMe();
  const qc = useQueryClient();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<Project[]>("GET", "/v1/projects") });
  const reload = useMutation({
    mutationFn: () => api<ReloadResult>("POST", "/v1/projects/reload"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects"] }),
  });

  return (
    <Card>
      <CardHeader className="flex items-start justify-between gap-4">
        <div>
          <CardTitle>Projects</CardTitle>
          <p className="mt-1 text-sm text-slate-500">
            Each project is a YAML file in <code>config/projects/</code>. Edit the file, then reload to make it the active version.
          </p>
        </div>
        {user.superAdmin ? (
          <Button variant="secondary" size="sm" onClick={() => reload.mutate()} disabled={reload.isPending}>
            <RefreshCw className={reload.isPending ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden /> Reload from files
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {reload.data ? <ReloadSummary result={reload.data} /> : null}
        {reload.isError ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {reload.error instanceof ApiError ? reload.error.message : "Reload failed."}
          </p>
        ) : null}
        {projects.isPending ? (
          <LoadingState />
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : projects.data.length === 0 ? (
          <EmptyState title="No projects loaded">Add a YAML file under config/projects/ and reload.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Project</Th>
                <Th>Status</Th>
                <Th>Config</Th>
                <Th>Segments</Th>
                <Th>Loaded</Th>
              </tr>
            </thead>
            <tbody>
              {projects.data.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link to="/settings/projects/$slug" params={{ slug: p.slug }} className="font-medium text-brand-700 hover:underline">
                      {p.name}
                    </Link>
                    <p className="font-mono text-xs text-slate-500">{p.slug}</p>
                  </Td>
                  <Td>{p.enabled ? <Badge tone="good">Enabled</Badge> : <Badge>Disabled</Badge>}</Td>
                  <Td>v{p.configVersion}</Td>
                  <Td className="text-slate-600">{p.segments.join(", ")}</Td>
                  <Td>{formatDateTime(p.loadedAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function ReloadSummary({ result }: { result: ReloadResult }) {
  return (
    <div role="status" className="space-y-2 rounded-md bg-slate-50 p-3 text-sm">
      {result.loaded.map((l) => (
        <p key={l.slug}>
          <span className="font-mono">{l.slug}</span>: {l.changed ? `updated to v${l.version}` : `unchanged (v${l.version})`}
        </p>
      ))}
      {result.rejected.map((r) => (
        <div key={r.file} className="text-red-800">
          <p>
            <span className="font-mono">{r.file}</span> was rejected; the previous version stays active.
          </p>
          <ul className="ml-5 list-disc">
            {r.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
