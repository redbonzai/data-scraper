import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";
import { formatPhone } from "@/lib/format";
import type { HiringContactSource, JobPosting } from "@/lib/types";

export const SOURCE_LABELS: Record<HiringContactSource, string> = {
  posting: "On the posting",
  site: "Company site",
  enrichment: "Apollo",
  inbox: "Company inbox",
};

/** The posting's hiring contact: who, how to reach them, where they came from, and a way to look (again). */
export function HiringContactCell({ job }: { job: JobPosting }) {
  const qc = useQueryClient();
  const find = useMutation({
    mutationFn: () => api<JobPosting>("POST", `/v1/job-postings/${job.id}/hiring-contact`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["job-postings"] });
      void qc.invalidateQueries({ queryKey: ["enrichment-usage"] });
    },
  });
  const c = job.hiringContact;
  const button = (label: string) => (
    <Button size="sm" variant="secondary" onClick={() => find.mutate()} disabled={find.isPending}>
      {find.isPending ? "Looking…" : label}
    </Button>
  );
  const error = find.isError ? (
    <p role="alert" className="text-xs text-red-700">
      {find.error instanceof ApiError ? find.error.message : "The lookup failed."}
    </p>
  ) : null;

  if (!c) {
    // Not looked up yet: show what the posting itself says, and offer a lookup for fresh postings.
    return (
      <div className="space-y-1">
        {job.contactEmail || job.contactPhone ? (
          <>
            {job.contactName ? <p>{job.contactName}</p> : null}
            {job.contactEmail ? <p>{job.contactEmail}</p> : null}
            {job.contactPhone ? <p>{formatPhone(job.contactPhone)}</p> : null}
          </>
        ) : (
          <p className="text-slate-500">Not looked up yet</p>
        )}
        {job.freshness === "fresh" ? button("Find contact") : null}
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {c.status === "found" ? (
        <>
          <p className="font-medium">
            {c.name ?? c.title}
            {c.name && c.title ? <span className="font-normal text-slate-500">, {c.title}</span> : null}
          </p>
          {c.email ? (
            <a href={`mailto:${c.email}`} className="block text-brand-700 hover:underline">
              {c.email}
            </a>
          ) : null}
          {c.phone ? <p>{formatPhone(c.phone)}</p> : null}
          <p className="flex flex-wrap items-center gap-1">
            <Badge tone={c.source === "enrichment" ? "brand" : "neutral"}>
              {c.source ? SOURCE_LABELS[c.source] : "Found"}
            </Badge>
            {c.credits ? (
              <span className="text-xs text-slate-500">
                {c.credits} credit{c.credits === 1 ? "" : "s"}
              </span>
            ) : null}
          </p>
        </>
      ) : (
        <>
          <p className="text-slate-600">None found</p>
          {c.reason ? <p className="text-xs text-slate-500">{c.reason}</p> : null}
        </>
      )}
      {c.steps.length ? (
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer">How it was looked up</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            {c.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </details>
      ) : null}
      {button(c.status === "found" ? "Look again" : "Try again")}
      {error}
    </div>
  );
}
