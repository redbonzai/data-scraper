import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import { formatAddress, formatPercent, formatPhone } from "@/lib/format";
import type { Finding, FindingKind, SiteFindings } from "@/lib/types";

const GROUPS: { kinds: FindingKind[]; label: string }[] = [
  { kinds: ["company_name", "description", "segment_hint"], label: "Company" },
  { kinds: ["email"], label: "Emails" },
  { kinds: ["phone"], label: "Phones" },
  { kinds: ["address"], label: "Addresses" },
  { kinds: ["social"], label: "Social profiles" },
  { kinds: ["person"], label: "People" },
  { kinds: ["job_title"], label: "Open roles" },
];

/** What the finding says, for people: formatted phones and addresses, names for people. */
export function displayValue(f: Finding): string {
  const d = f.data ?? {};
  if (f.kind === "phone") return formatPhone(f.value);
  if (f.kind === "address") return formatAddress(d as Parameters<typeof formatAddress>[0]);
  if (f.kind === "person") return [d.name, d.title].filter((x) => typeof x === "string" && x).join(", ") || f.value;
  if (f.kind === "segment_hint") return f.value === "staffing_agency" ? "Looks like a staffing agency" : f.value;
  return f.value;
}

function tags(f: Finding): string[] {
  const d = f.data ?? {};
  const out: string[] = [];
  if (typeof d.role === "string") out.push(d.role);
  if (d.fax === true) out.push("fax");
  if (f.kind === "email") out.push(d.generic ? "generic inbox" : "personal");
  if (f.kind === "email" && d.sameSite === false) out.push("other domain");
  if (typeof d.network === "string") out.push(d.network);
  return [...new Set(out)];
}

const confidenceTone = (c: number) => (c >= 0.85 ? "good" : c >= 0.6 ? "neutral" : "warn");

export function SiteFindingsCard({ siteId }: { siteId: string }) {
  const qc = useQueryClient();
  const findings = useQuery({
    queryKey: ["site-findings", siteId],
    queryFn: () => api<SiteFindings>("GET", `/v1/sites/${siteId}/findings`),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.status === "pending") ? 4000 : false),
  });
  const reExtract = useMutation({
    mutationFn: () => api<SiteFindings>("POST", `/v1/sites/${siteId}/extract`),
    onSuccess: (data) => {
      qc.setQueryData(["site-findings", siteId], data);
      void qc.invalidateQueries({ queryKey: ["site", siteId] });
    },
  });

  const counts = findings.data?.pages.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.status]: (acc[p.status] ?? 0) + 1 }), {});
  const problems = findings.data?.pages.filter((p) => p.status === "skipped" || p.status === "failed") ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle>Extracted details</CardTitle>
          <p className="mt-1 text-xs text-slate-500">
            Read from the stored pages by rules. Each value shows the text it came from.
            {counts ? ` ${counts.done ?? 0} of ${findings.data!.pages.length} pages read.` : ""}
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => reExtract.mutate()} disabled={reExtract.isPending || findings.isPending}>
          <RefreshCw className={reExtract.isPending ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden />
          Re-extract
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {reExtract.isError ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {reExtract.error instanceof ApiError ? reExtract.error.message : "Re-extraction failed."}
          </p>
        ) : null}
        {problems.length ? (
          <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            {problems.length} page{problems.length === 1 ? "" : "s"} could not be read: {problems[0]!.reason}
          </p>
        ) : null}
        {findings.isPending ? (
          <LoadingState />
        ) : findings.isError ? (
          <ErrorState error={findings.error} onRetry={() => void findings.refetch()} />
        ) : findings.data.findings.length === 0 ? (
          <EmptyState title={findings.data.pages.length ? "Nothing found yet" : "No pages to read"}>
            {findings.data.pages.some((p) => p.status === "pending") ? "Pages are being read now." : "No emails, phones or addresses were found on the stored pages."}
          </EmptyState>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {GROUPS.map((g) => {
              const items = findings.data.findings.filter((f) => g.kinds.includes(f.kind));
              if (!items.length) return null;
              return (
                <section key={g.label} aria-label={g.label}>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {g.label} <span className="font-normal">({items.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {items.map((f) => (
                      <li key={`${f.kind}:${f.value}`} className="rounded-md border border-slate-200 p-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all font-medium text-slate-900">{displayValue(f)}</span>
                          {tags(f).map((t) => (
                            <Badge key={t}>{t}</Badge>
                          ))}
                          <Badge tone={confidenceTone(f.confidence)} title="Confidence">
                            {formatPercent(f.confidence)}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          <span className="italic">“{f.evidence}”</span> · {f.method} on{" "}
                          {f.sources.map((s, i) => (
                            <span key={s.pageId}>
                              {i ? ", " : ""}
                              <a href={s.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                {s.pageType}
                              </a>
                            </span>
                          ))}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
