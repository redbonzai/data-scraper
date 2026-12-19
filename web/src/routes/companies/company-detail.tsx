import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { formatAddress, formatDateTime, formatPercent, formatPhone, SEGMENT_LABELS } from "@/lib/format";
import type { Company, ContactPoint } from "@/lib/types";
import { CompanyJobsCard } from "./company-jobs";

function PointValue({ p }: { p: ContactPoint }) {
  if (p.type === "email")
    return (
      <a href={`mailto:${p.value}`} className="hover:underline">
        {p.value}
      </a>
    );
  if (p.type === "phone")
    return (
      <a href={`tel:${p.value}`} className="hover:underline">
        {formatPhone(p.value)}
      </a>
    );
  return (
    <a href={p.value} target="_blank" rel="noopener noreferrer" className="hover:underline">
      {p.value.replace(/^https:\/\//, "")}
    </a>
  );
}

export function CompanyDetailPage({ id }: { id: string }) {
  const company = useQuery({
    queryKey: ["company", id],
    queryFn: () => api<Company>("GET", `/v1/companies/${id}`),
  });
  if (company.isPending) return <LoadingState />;
  if (company.isError) return <ErrorState error={company.error} onRetry={() => void company.refetch()} />;
  const c = company.data;
  const people = new Map(c.contacts.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6">
      <div>
        <Link to="/companies" className="text-sm text-slate-500 hover:underline">
          ← Companies
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-3 text-2xl font-semibold">
          {c.name}
          <Badge>{SEGMENT_LABELS[c.segment]}</Badge>
          {c.hiring ? <Badge tone="good">hiring</Badge> : null}
        </h1>
        {c.domain ? (
          <a
            href={`https://${c.domain}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm text-slate-600 hover:underline"
          >
            {c.domain} <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        ) : null}
        {c.description ? <p className="mt-2 max-w-3xl text-sm text-slate-700">{c.description}</p> : null}
      </div>

      <Card>
        <CardContent className="py-5">
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-slate-500">Country</dt>
              <dd>{[c.city, c.country].filter(Boolean).join(", ") || "Unknown"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Personal data</dt>
              <dd>
                {c.personalData === "full" ? (
                  <Badge tone="good">kept ({c.region})</Badge>
                ) : (
                  <Badge
                    tone="warn"
                    title="Decision 0006: outside enabled regions only generic inboxes are kept"
                  >
                    generic inboxes only{c.region ? ` (${c.region})` : ""}
                  </Badge>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Projects</dt>
              <dd>{c.projects.join(", ") || "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Last read</dt>
              <dd>{formatDateTime(c.lastExtractedAt)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {c.domain && c.projects.length ? <CompanyJobsCard domain={c.domain} projects={c.projects} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>Contact points</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <thead>
              <tr>
                <Th>Value</Th>
                <Th>Type</Th>
                <Th>Role</Th>
                <Th>Confidence</Th>
                <Th>Evidence</Th>
              </tr>
            </thead>
            <tbody>
              {c.contactPoints.map((p) => (
                <tr key={p.id} className={p.suppressed ? "text-slate-400" : undefined}>
                  <Td className="break-all font-medium">
                    <PointValue p={p} />
                    {p.suppressed ? (
                      <Badge tone="bad" className="ml-2">
                        suppressed
                      </Badge>
                    ) : null}
                    {p.contactId ? <p className="text-xs text-slate-500">{people.get(p.contactId)}</p> : null}
                  </Td>
                  <Td>{p.type}</Td>
                  <Td>{p.role ?? "—"}</Td>
                  <Td>{formatPercent(p.confidence)}</Td>
                  <Td className="max-w-sm text-xs text-slate-500">
                    {p.provenance[0] ? (
                      <>
                        <span className="italic">“{p.provenance[0].evidence}”</span>
                        {p.provenance[0].url ? (
                          <>
                            {" "}
                            ·{" "}
                            <a
                              href={p.provenance[0].url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:underline"
                            >
                              source
                            </a>
                          </>
                        ) : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>People</CardTitle>
          </CardHeader>
          <CardContent>
            {c.contacts.length === 0 ? (
              <EmptyState title="No named people">
                {c.personalData === "full"
                  ? "None were found on the site."
                  : "Not kept for this region (generic inboxes only)."}
              </EmptyState>
            ) : (
              <ul className="space-y-2 text-sm">
                {c.contacts.map((p) => (
                  <li key={p.id}>
                    <span className="font-medium">{p.name}</span>
                    {p.title ? <span className="text-slate-500">, {p.title}</span> : null}
                    {p.suppressed ? (
                      <Badge tone="bad" className="ml-2">
                        suppressed
                      </Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Locations</CardTitle>
          </CardHeader>
          <CardContent>
            {c.locations.length === 0 ? (
              <EmptyState title="No addresses found" />
            ) : (
              <ul className="space-y-2 text-sm">
                {c.locations.map((l) => (
                  <li key={l.id}>
                    {formatAddress(l)} {l.isHq ? <Badge tone="brand">main</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Hiring signals</CardTitle>
        </CardHeader>
        <CardContent>
          {c.hiringSignals.length === 0 ? (
            <EmptyState title="No open roles seen" />
          ) : (
            <ul className="space-y-1 text-sm">
              {c.hiringSignals.map((h) => (
                <li key={h.id} className="flex justify-between gap-4">
                  {h.url ? (
                    <a href={h.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {h.roleTitle}
                    </a>
                  ) : (
                    h.roleTitle
                  )}
                  <span className="whitespace-nowrap text-xs text-slate-500">
                    last seen {formatDateTime(h.lastSeenAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
