import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { formatDay } from "@/lib/format";
import type { EnrichmentUsage, JobPosting, Paginated, TargetSource } from "@/lib/types";
import { useProjectPicker } from "@/lib/use-project";
import { HiringContactCell } from "./hiring-contact-cell";

const control = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";

export function JobPostingsPage({ source }: { source?: string }) {
  const { projects, slug } = useProjectPicker();
  const [f, setF] = useState({
    freshness: "fresh",
    origin: "",
    sourceId: source ?? "",
    company: "",
    location: "",
    q: "",
    hasContact: "",
    hiringContact: "",
  });
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }));
    setPage(1);
  };
  const sources = useQuery({
    queryKey: ["target-sources", slug],
    queryFn: () => api<TargetSource[]>("GET", `/v1/projects/${slug}/target-sources`),
    enabled: !!slug,
  });
  const query = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ""));
  const jobs = useQuery({
    queryKey: ["job-postings", slug, query, page],
    queryFn: () =>
      api<Paginated<JobPosting>>("GET", "/v1/job-postings", {
        query: { projectSlug: slug!, ...query, page, pageSize: 50 },
      }),
    enabled: !!slug,
    placeholderData: (prev) => prev,
  });
  const qc = useQueryClient();
  const usage = useQuery({
    queryKey: ["enrichment-usage"],
    queryFn: () => api<EnrichmentUsage>("GET", "/v1/enrichment/usage"),
  });
  const findAll = useMutation({
    mutationFn: () =>
      api<{ queued: number }>("POST", "/v1/job-postings/hiring-contacts", { body: { projectSlug: slug } }),
    onSuccess: () => {
      // The worker fills them in over the next minutes.
      setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ["job-postings"] });
        void qc.invalidateQueries({ queryKey: ["enrichment-usage"] });
      }, 5000);
    },
  });
  const readAll = useMutation({
    mutationFn: () =>
      api<{ queued: number }>("POST", "/v1/company-jobs/read-all", { body: { projectSlug: slug } }),
  });
  if (projects.isError) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Job postings</h1>
          <p className="mt-1 text-sm text-slate-500">
            Warehouse jobs from directed searches and from the companies general searches found (their sites,
            job boards and, when you ask, Apollo). "Last 7 days" counts today. Jobs without a posted date are
            listed separately and never used for outreach.
          </p>
        </div>
        <div className="text-right">
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => readAll.mutate()}
              disabled={!slug || readAll.isPending}
            >
              Read all companies' jobs
            </Button>
            <Button onClick={() => findAll.mutate()} disabled={!slug || findAll.isPending}>
              Find hiring contacts
            </Button>
          </div>
          {usage.data ? (
            <p className="mt-1 text-xs text-slate-500">
              {usage.data.usingFake
                ? "Fake Apollo (no credits spent)"
                : usage.data.configured
                  ? `Apollo credits this month: ${usage.data.usedThisMonth.toLocaleString()} of ${usage.data.creditsPerMonth.toLocaleString()}`
                  : "Apollo is not set up: only postings and company sites are used"}
            </p>
          ) : null}
        </div>
      </div>
      {findAll.isSuccess ? (
        <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
          {findAll.data.queued
            ? `Looking up ${findAll.data.queued} fresh posting${findAll.data.queued === 1 ? "" : "s"}. Contacts appear as the worker finds them.`
            : "Every fresh posting has already been looked up."}
        </p>
      ) : null}
      {readAll.isSuccess ? (
        <p role="status" className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
          {readAll.data.queued
            ? `Reading the jobs of ${readAll.data.queued} crawled compan${readAll.data.queued === 1 ? "y" : "ies"}. They appear here as each site is read.`
            : "No crawled companies to read yet (or reading company jobs is switched off)."}
        </p>
      ) : null}
      {findAll.isError ? (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {findAll.error instanceof ApiError ? findAll.error.message : "Couldn't start the lookup."}
        </p>
      ) : null}
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <select aria-label="Posted" value={f.freshness} onChange={set("freshness")} className={control}>
              <option value="fresh">Last 7 days</option>
              <option value="undated">No posted date</option>
              <option value="stale">Older</option>
              <option value="all">All</option>
            </select>
            <select aria-label="Found on" value={f.origin} onChange={set("origin")} className={control}>
              <option value="">Found anywhere</option>
              <option value="directed">Directed searches</option>
              <option value="company_site">Company sites</option>
              <option value="job_board">Job boards</option>
              <option value="apollo">Apollo</option>
            </select>
            <select aria-label="Site" value={f.sourceId} onChange={set("sourceId")} className={control}>
              <option value="">All sites</option>
              {sources.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Hiring contact"
              value={f.hiringContact}
              onChange={set("hiringContact")}
              className={control}
            >
              <option value="">Any hiring contact</option>
              <option value="found">Contact found</option>
              <option value="none">None found</option>
              <option value="pending">Not looked up yet</option>
            </select>
            <select
              aria-label="Contact"
              value={f.hasContact}
              onChange={set("hasContact")}
              className={control}
            >
              <option value="">Posting contact: any</option>
              <option value="true">Posting names a contact</option>
              <option value="false">Posting names no one</option>
            </select>
            <input
              aria-label="Search title"
              placeholder="Title or text"
              value={f.q}
              onChange={set("q")}
              className={control}
            />
            <input
              aria-label="Company"
              placeholder="Company"
              value={f.company}
              onChange={set("company")}
              className={control}
            />
            <input
              aria-label="Location"
              placeholder="City or state (TX)"
              value={f.location}
              onChange={set("location")}
              className={control}
            />
          </div>
          {jobs.isError ? (
            <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />
          ) : jobs.isPending ? (
            <LoadingState />
          ) : jobs.data.data.length === 0 ? (
            <EmptyState title="No job postings match">
              Run a directed or general search, or change the filters.
            </EmptyState>
          ) : (
            <>
              <p className="text-sm text-slate-500">{jobs.data.meta.total} postings</p>
              <Table>
                <thead>
                  <tr>
                    <Th>Posted</Th>
                    <Th>Job</Th>
                    <Th>Company</Th>
                    <Th>Location</Th>
                    <Th>Hiring contact</Th>
                    <Th>Found on</Th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.data.data.map((j) => (
                    <tr key={j.id}>
                      <Td className="whitespace-nowrap">
                        {j.postedOn ? formatDay(j.postedOn) : <StatusBadge value="undated" />}
                        {j.sourceUpdatedOn && !j.postedOn ? (
                          <p className="text-xs text-slate-500">updated {formatDay(j.sourceUpdatedOn)}</p>
                        ) : null}
                      </Td>
                      <Td className="max-w-md">
                        <a
                          href={j.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {j.title}
                        </a>
                        {j.excerpt ? (
                          <p className="line-clamp-2 text-xs text-slate-500">{j.excerpt}</p>
                        ) : null}
                      </Td>
                      <Td>
                        {j.companyId ? (
                          <Link
                            to="/companies/$id"
                            params={{ id: j.companyId }}
                            className="text-brand-700 hover:underline"
                          >
                            {j.companyName}
                          </Link>
                        ) : (
                          (j.companyName ?? "—")
                        )}
                      </Td>
                      <Td className="whitespace-nowrap">
                        {[j.city, j.state].filter(Boolean).join(", ") || "—"}
                      </Td>
                      <Td className="min-w-56">
                        <HiringContactCell job={j} />
                      </Td>
                      <Td>{j.sourceName}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={jobs.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
