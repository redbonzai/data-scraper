import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { AuditEntry, Paginated } from "@/lib/types";

export function AuditPage() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const entries = useQuery({
    queryKey: ["audit-log", page, action, actor],
    queryFn: () =>
      api<Paginated<AuditEntry>>("GET", "/v1/audit-log", {
        query: { page, pageSize: 50, action: action || undefined, actor: actor || undefined },
      }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <p className="mt-1 text-sm text-slate-500">Every sign-in, denial and settings change, newest first.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex gap-3">
          <input
            aria-label="Filter by action"
            placeholder="Action, e.g. access_rule.created"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="h-9 w-72 rounded-md border border-slate-300 px-2 text-sm"
          />
          <input
            aria-label="Filter by actor"
            placeholder="Actor email"
            value={actor}
            onChange={(e) => {
              setActor(e.target.value);
              setPage(1);
            }}
            className="h-9 w-64 rounded-md border border-slate-300 px-2 text-sm"
          />
        </div>
        {entries.isPending ? (
          <LoadingState />
        ) : entries.isError ? (
          <ErrorState error={entries.error} onRetry={() => void entries.refetch()} />
        ) : entries.data.data.length === 0 ? (
          <EmptyState title="No matching entries" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Actor</Th>
                  <Th>Action</Th>
                  <Th>Target</Th>
                </tr>
              </thead>
              <tbody>
                {entries.data.data.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(e.createdAt)}</Td>
                    <Td>{e.actor}</Td>
                    <Td className="font-mono text-xs">{e.action}</Td>
                    <Td className="text-slate-500">
                      {e.entityType}
                      {e.entityId ? ` · ${e.entityId}` : ""}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager meta={entries.data.meta} onPage={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
