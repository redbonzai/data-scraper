import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Play, Plus, RefreshCw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { meQuery } from "@/lib/auth";
import { formatDateTime, formatDuration } from "@/lib/format";
import type { DirectedRun, Paginated, TargetSource } from "@/lib/types";
import { useProjectPicker } from "@/lib/use-project";

const field = "h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm";
const ACTIVE = new Set(["queued", "running"]);
const ADAPTERS: Record<string, string> = {
  jooble: "Jooble API",
  jibe: "Careers site job list",
  job_pages: "Job pages",
  greenhouse: "Greenhouse feed",
  lever: "Lever feed",
  smartrecruiters: "SmartRecruiters feed",
};

const runnable = (s: TargetSource) => s.active && s.support === "supported" && s.termsStatus !== "restricted";

function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  const issues = error instanceof ApiError ? ((error.details?.issues as string[] | undefined) ?? []) : [];
  return (
    <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
      {error instanceof ApiError ? error.message : "The action failed."}
      {issues.length ? (
        <ul className="list-disc pl-5">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function DirectedSearchesPage() {
  const { projects, slug, setSlug } = useProjectPicker();
  if (projects.isPending) return <LoadingState />;
  if (projects.isError) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  if (!slug)
    return (
      <EmptyState title="No projects loaded">Add a YAML file under config/projects/ and reload.</EmptyState>
    );
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Directed searches</h1>
        {projects.data.length > 1 ? (
          <select
            aria-label="Project"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
          >
            {projects.data.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <SourcesCard slug={slug} />
      <RunsCard slug={slug} />
    </div>
  );
}

function SourcesCard({ slug }: { slug: string }) {
  const qc = useQueryClient();
  const me = useQuery(meQuery);
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState<string | null>(null);
  const key = ["target-sources", slug];
  const sources = useQuery({
    queryKey: key,
    queryFn: () => api<TargetSource[]>("GET", `/v1/projects/${slug}/target-sources`),
    refetchInterval: (q) => (q.state.data?.some((s) => s.support === "pending") ? 3000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const toggle = useMutation({
    mutationFn: (s: TargetSource) =>
      api<TargetSource>("PATCH", `/v1/target-sources/${s.id}`, { body: { active: !s.active } }),
    onSettled: refresh,
  });
  const check = useMutation({
    mutationFn: (id: string) => api<TargetSource>("POST", `/v1/target-sources/${id}/check`),
    onSettled: refresh,
  });
  const run = useMutation({
    mutationFn: (id: string) => api<DirectedRun>("POST", `/v1/target-sources/${id}/runs`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["directed-runs", slug] }),
  });

  return (
    <Card>
      <CardHeader className="flex items-start justify-between gap-4">
        <div>
          <CardTitle>Sites to search</CardTitle>
          <p className="mt-1 text-sm text-slate-500">
            Only these sites are read, for warehouse jobs posted in the last 7 days. Each one is checked
            first; sites whose terms prohibit it are never read.
          </p>
        </div>
        <Button size="sm" onClick={() => setAdding((a) => !a)}>
          <Plus className="h-4 w-4" aria-hidden /> Add site
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {adding ? (
          <AddSource
            slug={slug}
            onDone={() => {
              setAdding(false);
              void refresh();
            }}
          />
        ) : null}
        <Problem error={run.error ?? toggle.error ?? check.error} />
        {sources.isPending ? (
          <LoadingState />
        ) : sources.isError ? (
          <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
        ) : sources.data.length === 0 ? (
          <EmptyState title="No sites yet">Add an employer's careers site or a job board.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Site</Th>
                <Th>Can it be read?</Th>
                <Th>Terms</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {sources.data.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-brand-700 hover:underline"
                    >
                      {s.name}
                    </a>{" "}
                    {s.active ? null : <Badge>Inactive</Badge>}
                    <p className="text-xs text-slate-500">
                      {s.kind === "employer" ? "Employer" : "Job board"} ·{" "}
                      {s.origin === "config" ? "from project YAML" : "added in the app"}
                      {s.locations.length ? ` · ${s.locations.join(", ")}` : ""}
                    </p>
                  </Td>
                  <Td className="max-w-sm">
                    {s.support === "pending" ? <Badge>Checking…</Badge> : <StatusBadge value={s.support} />}{" "}
                    {s.support === "supported" && s.adapter ? (
                      <span className="text-xs text-slate-500">
                        {ADAPTERS[s.adapter.type] ?? s.adapter.type}
                      </span>
                    ) : null}
                    {s.supportReason ? (
                      <p className="mt-1 text-xs text-slate-500">{s.supportReason}</p>
                    ) : null}
                  </Td>
                  <Td className="max-w-xs">
                    <TermsBadge source={s} />
                    {s.termsNote ? <p className="mt-1 text-xs text-slate-500">{s.termsNote}</p> : null}
                    {me.data?.user.superAdmin && s.termsStatus !== "allowed" ? (
                      clearing === s.id ? (
                        <TermsForm
                          source={s}
                          onDone={() => {
                            setClearing(null);
                            void refresh();
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="mt-1 text-xs text-brand-700 hover:underline"
                          onClick={() => setClearing(s.id)}
                        >
                          Record a decision
                        </button>
                      )
                    ) : null}
                  </Td>
                  <Td className="space-x-1 text-right whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!runnable(s) || run.isPending}
                      onClick={() => run.mutate(s.id)}
                      aria-label={`Search ${s.name}`}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden /> Search now
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={check.isPending || s.support === "pending"}
                      onClick={() => check.mutate(s.id)}
                      aria-label={`Check ${s.name} again`}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate(s)}
                      aria-label={`${s.active ? "Deactivate" : "Activate"} ${s.name}`}
                    >
                      {s.active ? "Deactivate" : "Activate"}
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function TermsBadge({ source }: { source: TargetSource }) {
  const badge =
    source.termsStatus === "restricted" ? (
      <Badge tone="bad">Prohibits collection</Badge>
    ) : source.termsStatus === "allowed" ? (
      <Badge tone="good">Cleared</Badge>
    ) : (
      <Badge tone="warn">Not reviewed</Badge>
    );
  return source.termsUrl ? (
    <a href={source.termsUrl} target="_blank" rel="noreferrer" title="Open the site's terms">
      {badge}
    </a>
  ) : (
    badge
  );
}

function TermsForm({ source, onDone }: { source: TargetSource; onDone: () => void }) {
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: (status: "allowed" | "restricted") =>
      api<TargetSource>("PUT", `/v1/target-sources/${source.id}/terms`, { body: { status, note } }),
    onSuccess: onDone,
  });
  return (
    <div className="mt-2 space-y-2">
      <label className="block text-xs">
        Basis (written permission, legal sign-off…)
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      <Problem error={save.error} />
      <div className="flex gap-1">
        <Button size="sm" disabled={!note.trim() || save.isPending} onClick={() => save.mutate("allowed")}>
          Clear it
        </Button>
        {source.termsStatus === "restricted" ? null : (
          <Button
            size="sm"
            variant="secondary"
            disabled={save.isPending}
            onClick={() => save.mutate("restricted")}
          >
            Mark prohibited
          </Button>
        )}
      </div>
    </div>
  );
}

function AddSource({ slug, onDone }: { slug: string; onDone: () => void }) {
  const [v, setV] = useState({ name: "", url: "", kind: "employer", companyDomain: "", locations: "" });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((s) => ({ ...s, [k]: e.target.value }));
  const employer = v.kind === "employer";
  const save = useMutation({
    mutationFn: () =>
      api<TargetSource>("POST", `/v1/projects/${slug}/target-sources`, {
        body: {
          name: v.name,
          url: v.url,
          kind: v.kind,
          companyName: employer ? v.name : null,
          companyDomain: (employer && v.companyDomain.trim()) || null,
          locations: v.locations
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
        },
      }),
    onSuccess: onDone,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">
          Name
          <input required value={v.name} onChange={set("name")} className={field} />
        </label>
        <label className="text-sm">
          Careers page or job board address
          <input
            required
            value={v.url}
            onChange={set("url")}
            placeholder="https://careers.example.com"
            className={field}
          />
        </label>
        <label className="text-sm">
          Type
          <select value={v.kind} onChange={set("kind")} className={field}>
            <option value="employer">Employer</option>
            <option value="job_board">Job board</option>
          </select>
        </label>
        {employer ? (
          <label className="text-sm">
            Company website
            <input
              value={v.companyDomain}
              onChange={set("companyDomain")}
              placeholder="example.com"
              className={field}
            />
          </label>
        ) : null}
        <label className="text-sm md:col-span-2">
          Only these states or cities (one per line; empty = all of the US)
          <textarea
            rows={2}
            value={v.locations}
            onChange={set("locations")}
            className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm"
          />
        </label>
      </div>
      <Problem error={save.error} />
      <Button type="submit" size="sm" disabled={save.isPending}>
        Add and check
      </Button>
    </form>
  );
}

function RunsCard({ slug }: { slug: string }) {
  const runs = useQuery({
    queryKey: ["directed-runs", slug],
    queryFn: () =>
      api<Paginated<DirectedRun>>("GET", "/v1/directed-runs", { query: { projectSlug: slug, pageSize: 20 } }),
    refetchInterval: (q) => (q.state.data?.data.some((r) => ACTIVE.has(r.status)) ? 3000 : false),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent searches</CardTitle>
      </CardHeader>
      <CardContent>
        {runs.isPending ? (
          <LoadingState />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />
        ) : runs.data.data.length === 0 ? (
          <EmptyState title="No searches yet">Start one with Search now.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Started</Th>
                <Th>Site</Th>
                <Th>Status</Th>
                <Th>New fresh jobs</Th>
                <Th>No date</Th>
                <Th>Too old</Th>
                <Th>Not warehouse / US</Th>
                <Th>Requests</Th>
                <Th>Duration</Th>
              </tr>
            </thead>
            <tbody>
              {runs.data.data.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">
                    {formatDateTime(r.createdAt)}
                    <p className="text-xs text-slate-500">
                      {r.trigger === "schedule" ? "Scheduled" : (r.requestedBy ?? "Manual")}
                    </p>
                  </Td>
                  <Td>
                    <Link
                      to="/job-postings"
                      search={{ source: r.sourceId }}
                      className="text-brand-700 hover:underline"
                    >
                      {r.sourceName}
                    </Link>
                  </Td>
                  <Td className="max-w-xs">
                    <StatusBadge value={r.status} />
                    {(r.error ?? r.note) ? (
                      <p className="mt-1 text-xs text-slate-500">{r.error ?? r.note}</p>
                    ) : null}
                  </Td>
                  <Td className="font-medium">{r.fresh}</Td>
                  <Td>{r.undated}</Td>
                  <Td>{r.stale}</Td>
                  <Td>{r.notRelevant}</Td>
                  <Td title={`${r.unchanged} already read, ${r.blockedRobots} blocked by robots.txt`}>
                    {r.pagesFetched + r.apiRequests}
                  </Td>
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
