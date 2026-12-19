import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Briefcase, Mail, Phone } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { formatDateTime, SEGMENT_LABELS } from "@/lib/format";
import type { CompanySummary, Paginated } from "@/lib/types";

type Flag = "" | "true" | "false";
const select = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";

export function CompaniesPage() {
  const [q, setQ] = useState("");
  const [segment, setSegment] = useState("");
  const [hasEmail, setHasEmail] = useState<Flag>("");
  const [hasPhone, setHasPhone] = useState<Flag>("");
  const [hiring, setHiring] = useState<Flag>("");
  const [sort, setSort] = useState("-firstFoundAt");
  const [page, setPage] = useState(1);
  const companies = useQuery({
    queryKey: ["companies", q, segment, hasEmail, hasPhone, hiring, sort, page],
    queryFn: () =>
      api<Paginated<CompanySummary>>("GET", "/v1/companies", {
        query: {
          q: q || undefined,
          segment: segment || undefined,
          hasEmail: hasEmail || undefined,
          hasPhone: hasPhone || undefined,
          hiring: hiring || undefined,
          sort,
          page,
          pageSize: 50,
        },
      }),
  });
  const on =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v);
      setPage(1);
    };
  const flag = (label: string, value: Flag, set: (v: Flag) => void) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => on(set)(e.target.value as Flag)}
      className={select}
    >
      <option value="">{label}: any</option>
      <option value="true">{label}: yes</option>
      <option value="false">{label}: no</option>
    </select>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Companies</h1>
        <p className="text-sm text-slate-500">
          Built from crawled sites. Contact details follow the region policy: outside enabled regions only
          generic inboxes are kept.
        </p>
      </div>
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="flex flex-wrap gap-3">
            <input
              aria-label="Search companies"
              placeholder="Name, domain, email or phone"
              value={q}
              onChange={(e) => on(setQ)(e.target.value)}
              className="h-9 w-72 rounded-md border border-slate-300 px-2 text-sm"
            />
            <select
              aria-label="Segment"
              value={segment}
              onChange={(e) => on(setSegment)(e.target.value)}
              className={select}
            >
              <option value="">Any segment</option>
              {Object.entries(SEGMENT_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            {flag("Email", hasEmail, setHasEmail)}
            {flag("Phone", hasPhone, setHasPhone)}
            {flag("Hiring", hiring, setHiring)}
            <select
              aria-label="Sort"
              value={sort}
              onChange={(e) => on(setSort)(e.target.value)}
              className={select}
            >
              <option value="-firstFoundAt">Newest first</option>
              <option value="firstFoundAt">Oldest first</option>
              <option value="name">Name</option>
            </select>
          </div>
          {companies.isPending ? (
            <LoadingState />
          ) : companies.isError ? (
            <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />
          ) : companies.data.data.length === 0 ? (
            <EmptyState title="No companies yet">
              Companies appear once crawled pages have been read. Run a search, or re-extract a site.
            </EmptyState>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Company</Th>
                    <Th>Segment</Th>
                    <Th>Location</Th>
                    <Th>Reach</Th>
                    <Th>Found</Th>
                  </tr>
                </thead>
                <tbody>
                  {companies.data.data.map((c) => (
                    <tr key={c.id}>
                      <Td>
                        <Link
                          to="/companies/$id"
                          params={{ id: c.id }}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {c.name}
                        </Link>
                        <p className="text-xs text-slate-500">{c.domain}</p>
                      </Td>
                      <Td>{SEGMENT_LABELS[c.segment]}</Td>
                      <Td>
                        {[c.city, c.country].filter(Boolean).join(", ") || "—"}
                        {c.personalData === "generic_inboxes_only" ? (
                          <Badge
                            tone="warn"
                            className="ml-2"
                            title="Only generic inboxes are kept for this company"
                          >
                            generic only
                          </Badge>
                        ) : null}
                      </Td>
                      <Td>
                        <span className="flex gap-2 text-slate-600">
                          <Mail
                            aria-label={c.hasEmail ? "Has email" : "No email"}
                            className={c.hasEmail ? "h-4 w-4" : "h-4 w-4 opacity-20"}
                          />
                          <Phone
                            aria-label={c.hasPhone ? "Has phone" : "No phone"}
                            className={c.hasPhone ? "h-4 w-4" : "h-4 w-4 opacity-20"}
                          />
                          <Briefcase
                            aria-label={c.hiring ? "Has open roles" : "No hiring signals"}
                            className={c.hiring ? "h-4 w-4" : "h-4 w-4 opacity-20"}
                          />
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap">{formatDateTime(c.firstFoundAt)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={companies.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
