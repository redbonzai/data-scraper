import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import type { LocationListSummary, Project, SearchProfile } from "@/lib/types";
import { runEstimate } from "./searches";

/** One entry per line (locations contain commas: "Houston, Texas, United States"). */
const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
/** Domains: one per line or comma-separated. */
const domains = (s: string) => lines(s.replace(/,/g, "\n"));

const CUSTOM = "__custom__";

interface Values {
  name: string;
  queries: string;
  locationList: string;
  locations: string;
  excludeDomains: string;
  segments: string[];
  maxResultsPerQuery: number;
  freshnessDays: number;
  schedule: string;
  active: boolean;
}

function initial(p: SearchProfile | undefined, lists: LocationListSummary[]): Values {
  const list = p?.locationSource.startsWith("metro_list:") ? p.locationSource.slice("metro_list:".length) : null;
  return {
    name: p?.name ?? "",
    queries: p?.queries.join("\n") ?? "",
    locationList: p ? (list ?? CUSTOM) : (lists.find((l) => l.name === "us_top_5")?.name ?? lists[0]?.name ?? CUSTOM),
    locations: list ? "" : (p?.locations.join("\n") ?? ""),
    excludeDomains: p?.excludeDomains.join("\n") ?? "",
    segments: p?.segments ?? [],
    maxResultsPerQuery: p?.maxResultsPerQuery ?? 10,
    freshnessDays: p?.freshnessDays ?? 7,
    schedule: p?.schedule ?? "",
    active: p?.active ?? true,
  };
}

/** Create (no id) or edit an app-created search profile. */
export function ProfileFormPage({ id, project }: { id?: string; project?: string }) {
  const profile = useQuery({
    queryKey: ["search-profile", id],
    queryFn: () => api<SearchProfile>("GET", `/v1/search-profiles/${id}`),
    enabled: !!id,
  });
  const slug = profile.data?.projectSlug ?? project;
  const lists = useQuery({ queryKey: ["location-lists"], queryFn: () => api<LocationListSummary[]>("GET", "/v1/config/location-lists") });
  const proj = useQuery({ queryKey: ["projects", slug], queryFn: () => api<Project>("GET", `/v1/projects/${slug}`), enabled: !!slug });

  const loading = (id && profile.isPending) || lists.isPending || (slug && proj.isPending);
  const failed = profile.error ?? lists.error ?? proj.error;
  if (failed) return <ErrorState error={failed} />;
  if (loading || !slug || !lists.data || !proj.data) return <LoadingState />;
  if (profile.data?.source === "config")
    return (
      <p className="text-sm">
        "{profile.data.name}" comes from <code>config/projects/{slug}.yaml</code>. Edit it there and reload projects.
      </p>
    );
  return <ProfileForm key={id ?? "new"} profile={profile.data} slug={slug} lists={lists.data} segments={proj.data.segments} />;
}

function ProfileForm({
  profile,
  slug,
  lists,
  segments,
}: {
  profile: SearchProfile | undefined;
  slug: string;
  lists: LocationListSummary[];
  segments: string[];
}) {
  const [v, setV] = useState<Values>(() => initial(profile, lists));
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((s) => ({ ...s, [k]: value }));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: v.name,
        queries: lines(v.queries),
        ...(v.locationList === CUSTOM ? { locations: lines(v.locations), locationList: null } : { locationList: v.locationList }),
        excludeDomains: domains(v.excludeDomains),
        segments: v.segments,
        maxResultsPerQuery: v.maxResultsPerQuery,
        freshnessDays: v.freshnessDays,
        schedule: v.schedule.trim() || null,
        active: v.active,
      };
      return profile
        ? api<SearchProfile>("PATCH", `/v1/search-profiles/${profile.id}`, { body })
        : api<SearchProfile>("POST", `/v1/projects/${slug}/search-profiles`, { body });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["search-profiles", slug] });
      await navigate({ to: "/searches" });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const listCount = lists.find((l) => l.name === v.locationList)?.count;
  const est = runEstimate({
    queries: lines(v.queries),
    locations: v.locationList === CUSTOM ? lines(v.locations) : Array.from({ length: listCount ?? 0 }),
    maxResultsPerQuery: v.maxResultsPerQuery,
  });
  const issues = save.error instanceof ApiError ? ((save.error.details?.issues as string[] | undefined) ?? []) : [];

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link to="/searches" className="text-sm text-slate-500 hover:underline">
          ← Searches
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">{profile ? `Edit ${profile.name}` : "New search profile"}</h1>
      </div>
      <Card>
        <CardContent className="py-5">
          <form onSubmit={submit} className="space-y-5" aria-label="Search profile">
            <Field label="Name">
              <input required maxLength={120} value={v.name} onChange={(e) => set("name", e.target.value)} className={input} />
            </Field>
            <Field label="Search queries" hint="One per line. Each query is searched in every location.">
              <textarea required rows={5} value={v.queries} onChange={(e) => set("queries", e.target.value)} className={input} />
            </Field>
            <Field label="Locations">
              <select value={v.locationList} onChange={(e) => set("locationList", e.target.value)} className={input}>
                {lists.map((l) => (
                  <option key={l.name} value={l.name}>
                    {l.name} ({l.count} locations)
                  </option>
                ))}
                <option value={CUSTOM}>Custom list…</option>
              </select>
              {v.locationList === CUSTOM ? (
                <textarea
                  aria-label="Custom locations"
                  rows={3}
                  placeholder={"Houston, Texas, United States\nPhoenix, Arizona, United States"}
                  value={v.locations}
                  onChange={(e) => set("locations", e.target.value)}
                  className={`${input} mt-2`}
                />
              ) : null}
            </Field>
            <Field label="Skip these domains" hint="One per line or comma-separated, e.g. indeed.com. Job boards and directories are skipped already.">
              <textarea rows={3} value={v.excludeDomains} onChange={(e) => set("excludeDomains", e.target.value)} className={input} />
            </Field>
            <fieldset>
              <legend className="text-sm font-medium">Segments</legend>
              <div className="mt-2 flex flex-wrap gap-4">
                {segments.map((s) => (
                  <label key={s} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={v.segments.includes(s)}
                      onChange={(e) => set("segments", e.target.checked ? [...v.segments, s] : v.segments.filter((x) => x !== s))}
                    />
                    {s.replace(/_/g, " ")}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-5 sm:grid-cols-3">
              <Field label="Results per search" hint="Above 10 costs 2 credits per search.">
                <input type="number" min={1} max={100} value={v.maxResultsPerQuery} onChange={(e) => set("maxResultsPerQuery", Number(e.target.value))} className={input} />
              </Field>
              <Field label="Skip repeats within (days)" hint="0 = always search.">
                <input type="number" min={0} max={90} value={v.freshnessDays} onChange={(e) => set("freshnessDays", Number(e.target.value))} className={input} />
              </Field>
              <Field label="Schedule (cron, UTC)" hint='Empty = on demand. e.g. "0 3 * * *"'>
                <input value={v.schedule} onChange={(e) => set("schedule", e.target.value)} placeholder="0 3 * * *" className={`${input} font-mono`} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} /> Active
            </label>
            <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-600" role="status">
              One run = {est.searches} searches, up to {est.credits} credits.
            </p>
            {save.isError ? (
              <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
                <p>{save.error instanceof ApiError ? save.error.message : "Couldn't save the profile."}</p>
                {issues.length ? (
                  <ul className="mt-1 ml-5 list-disc">
                    {issues.map((i) => (
                      <li key={i}>{i}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" disabled={save.isPending}>
                {profile ? "Save changes" : "Create profile"}
              </Button>
              <Button asChild variant="ghost">
                <Link to="/searches">Cancel</Link>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

const input = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}
