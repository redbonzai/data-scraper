import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, formatDay } from "@/lib/format";
import type { ApolloJobsResult, CompanyJobs, CreditEstimate, JobSourceLine } from "@/lib/types";

const STATUS_WORDS: Record<JobSourceLine["status"], string> = {
  read: "read",
  partial: "read in part",
  failed: "couldn't be read",
  unsupported: "can't be read yet",
  nothing: "no jobs found",
};
const credits = (n: number) => `${n} Apollo credit${n === 1 ? "" : "s"}`;

/**
 * Task 5.7a (Decision 0018): the company's open jobs, where they were read from, reading them again, and finding
 * them in Apollo after the admin has seen and confirmed the cost.
 */
export function CompanyJobsCard({ domain, projects }: { domain: string; projects: string[] }) {
  const qc = useQueryClient();
  const [slug, setSlug] = useState(projects[0]!);
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState(false);
  const key = ["company-jobs", slug, domain, page];
  const jobs = useQuery({
    queryKey: key,
    queryFn: () =>
      api<CompanyJobs>("GET", "/v1/company-jobs", {
        query: { projectSlug: slug, domain, page, pageSize: 25 },
      }),
  });
  const estimate = useQuery({
    queryKey: ["apollo-estimate", domain],
    queryFn: () => api<CreditEstimate>("GET", "/v1/company-jobs/apollo-estimate", { query: { domain } }),
    enabled: asking,
  });
  const readAgain = useMutation({
    mutationFn: () =>
      api<{ queued: boolean; reason: string | null }>("POST", "/v1/company-jobs/read", {
        body: { projectSlug: slug, domain },
      }),
  });
  const apollo = useMutation({
    mutationFn: (confirmCredits: number) =>
      api<ApolloJobsResult>("POST", "/v1/company-jobs/apollo", {
        body: { projectSlug: slug, domain, confirmCredits },
      }),
    onSuccess: () => {
      setAsking(false);
      void qc.invalidateQueries({ queryKey: ["company-jobs", slug, domain] });
      void qc.invalidateQueries({ queryKey: ["apollo-estimate", domain] });
    },
    // The price changed since the admin looked (409): show the new one and let them confirm again.
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) void estimate.refetch();
    },
  });

  const data = jobs.data;
  const total = data?.postings.meta.total ?? 0;
  const read = data?.read ?? null;
  const e = estimate.data;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">Jobs {data ? <Badge>{total}</Badge> : null}</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {projects.length > 1 ? (
            <select
              aria-label="Project"
              value={slug}
              onChange={(ev) => {
                setSlug(ev.target.value);
                setPage(1);
              }}
              className="h-8 rounded-md border border-slate-300 bg-white px-2 text-sm"
            >
              {projects.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            disabled={readAgain.isPending}
            onClick={() => readAgain.mutate()}
          >
            Read jobs again
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {readAgain.isSuccess ? (
          <p role="status" className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
            {readAgain.data.queued
              ? "Reading this company's site and job boards again. Refresh in a minute or two."
              : readAgain.data.reason}
          </p>
        ) : null}
        {jobs.isPending ? (
          <LoadingState />
        ) : jobs.isError ? (
          <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />
        ) : (
          <>
            {read ? (
              <div className="text-sm">
                <p className="text-slate-600">
                  Last read {formatDateTime(read.readAt)}: {read.kept} warehouse-related job
                  {read.kept === 1 ? "" : "s"} of {read.found} found
                  {read.closed ? `; ${read.closed} no longer listed` : ""}.
                </p>
                <ul className="mt-1 space-y-0.5 text-slate-600">
                  {read.sources.map((s) => (
                    <li key={s.name}>
                      <span className="font-medium text-slate-800">{s.name}</span>: {STATUS_WORDS[s.status]}
                      {s.found ? `, ${s.kept} of ${s.found} kept` : ""}
                      {s.note ? ` (${s.note})` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                This company's jobs haven't been read yet. They are read after its site is crawled.
              </p>
            )}

            {total > 0 ? (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Job</Th>
                      <Th>Location</Th>
                      <Th>Posted</Th>
                      <Th>Found on</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data!.postings.data.map((j) => (
                      <tr key={j.id}>
                        <Td className="max-w-md">
                          <a
                            href={j.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-brand-700 hover:underline"
                          >
                            {j.title}
                          </a>
                        </Td>
                        <Td className="whitespace-nowrap">
                          {[j.city, j.state].filter(Boolean).join(", ") || "—"}
                        </Td>
                        <Td className="whitespace-nowrap">
                          {j.postedOn ? formatDay(j.postedOn) : "No date"}{" "}
                          {j.freshness === "fresh" ? <Badge tone="good">fresh</Badge> : null}
                        </Td>
                        <Td>{j.sourceName}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pager meta={data!.postings.meta} onPage={setPage} />
              </>
            ) : (
              <div className="space-y-2 rounded-md border border-slate-200 p-3 text-sm">
                <p>No jobs found on this company's site or job boards.</p>
                {!asking ? (
                  <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
                    Find jobs in Apollo…
                  </Button>
                ) : estimate.isPending ? (
                  <LoadingState />
                ) : estimate.isError ? (
                  <ErrorState error={estimate.error} onRetry={() => void estimate.refetch()} />
                ) : e && !e.available ? (
                  <p role="alert" className="rounded-md bg-amber-50 p-2 text-amber-900">
                    Apollo can't be used for this: {e.reason}
                  </p>
                ) : e ? (
                  <div aria-label="Confirm Apollo spend" className="space-y-2">
                    <p>
                      {e.credits === 0
                        ? "Apollo already listed this company's jobs today, so this costs nothing."
                        : `This uses ${credits(e.credits)}.`}{" "}
                      {e.remaining} of {e.creditsPerMonth} left this month.
                      {e.usingFake ? " (Test mode: Apollo isn't called.)" : ""}
                    </p>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={apollo.isPending} onClick={() => apollo.mutate(e.credits)}>
                        Find jobs in Apollo ({credits(e.credits)})
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setAsking(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
            {apollo.isSuccess ? (
              <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
                Apollo listed {apollo.data.found} job{apollo.data.found === 1 ? "" : "s"}; {apollo.data.kept}{" "}
                warehouse-related kept. {credits(apollo.data.credits)} used.
              </p>
            ) : null}
            {apollo.isError ? (
              <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
                {apollo.error instanceof ApiError ? apollo.error.message : "Apollo couldn't be asked."}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
