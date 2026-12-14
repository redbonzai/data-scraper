import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { Paginated, Suppression, SuppressionKind } from "@/lib/types";

const field = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";

export function SuppressionsPage() {
  const qc = useQueryClient();
  const [filterKind, setFilterKind] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["suppressions", filterKind, q, page],
    queryFn: () => api<Paginated<Suppression>>("GET", "/v1/suppressions", { query: { kind: filterKind || undefined, q: q || undefined, page, pageSize: 50 } }),
  });

  const [kind, setKind] = useState<SuppressionKind>("email");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const add = useMutation({
    mutationFn: () => api<Suppression>("POST", "/v1/suppressions", { body: { kind, value, reason } }),
    onSuccess: () => {
      setValue("");
      setReason("");
      void qc.invalidateQueries({ queryKey: ["suppressions"] });
      void qc.invalidateQueries({ queryKey: ["companies"] });
      void qc.invalidateQueries({ queryKey: ["company"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Add to the do-not-contact list</CardTitle>
          <p className="mt-1 text-xs text-slate-500">Matching contact points are flagged as suppressed everywhere, now and in future crawls. A domain covers every email at it and the whole company.</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="mb-1 block text-slate-600">Kind</span>
              <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as SuppressionKind)} className={field}>
                <option value="email">Email</option>
                <option value="phone">Phone</option>
                <option value="domain">Domain</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-slate-600">Value</span>
              <input aria-label="Value" required value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "email" ? "name@company.com" : kind === "phone" ? "(713) 555-0100" : "company.com"} className={`${field} w-64`} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-slate-600">Reason</span>
              <input aria-label="Reason" required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Asked to be removed" className={`${field} w-72`} />
            </label>
            <Button type="submit" disabled={add.isPending || !value.trim() || !reason.trim()}>
              Suppress
            </Button>
          </form>
          {add.isError ? (
            <p role="alert" className="mt-3 text-sm text-red-700">
              {add.error instanceof ApiError ? add.error.message : "Couldn't add it."}
            </p>
          ) : null}
          {add.isSuccess ? (
            <p role="status" className="mt-3 text-sm text-green-700">
              Added {add.data.value}.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="flex flex-wrap gap-3">
            <input aria-label="Search suppressions" placeholder="Search" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} className={`${field} w-64`} />
            <select aria-label="Filter kind" value={filterKind} onChange={(e) => (setFilterKind(e.target.value), setPage(1))} className={field}>
              <option value="">All kinds</option>
              <option value="email">Emails</option>
              <option value="phone">Phones</option>
              <option value="domain">Domains</option>
            </select>
          </div>
          {list.isPending ? (
            <LoadingState />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : list.data.data.length === 0 ? (
            <EmptyState title="Nobody suppressed yet" />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Value</Th>
                    <Th>Kind</Th>
                    <Th>Reason</Th>
                    <Th>Added</Th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((s) => (
                    <tr key={s.id}>
                      <Td className="font-medium">{s.value}</Td>
                      <Td>{s.kind}</Td>
                      <Td className="max-w-sm">{s.reason}</Td>
                      <Td className="whitespace-nowrap text-xs text-slate-500">
                        {formatDateTime(s.createdAt)}
                        {s.createdBy ? ` by ${s.createdBy}` : ""}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager meta={list.data.meta} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
