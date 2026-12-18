import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api } from "@/lib/api-client";
import { formatPhone } from "@/lib/format";
import type { CallOutcome, OutreachCall, Paginated } from "@/lib/types";

const control = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";
const OUTCOMES: Record<CallOutcome, string> = {
  spoke: "Spoke with them",
  left_message: "Left a message",
  not_interested: "Not interested",
  do_not_call: "Do not call again",
};

export function CallList() {
  const [outcome, setOutcome] = useState("open");
  const [page, setPage] = useState(1);
  const calls = useQuery({
    queryKey: ["outreach-calls", outcome, page],
    queryFn: () => api<Paginated<OutreachCall>>("GET", "/v1/outreach/calls", { query: { ...(outcome ? { outcome } : {}), page, pageSize: 20 } }),
    placeholderData: (prev) => prev,
  });
  return (
    <Card>
      <CardContent className="space-y-4">
        <select
          aria-label="Calls"
          className={control}
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value);
            setPage(1);
          }}
        >
          <option value="open">Not called yet</option>
          <option value="">All</option>
          {Object.entries(OUTCOMES).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {calls.isError ? (
          <ErrorState error={calls.error} onRetry={() => void calls.refetch()} />
        ) : calls.isPending ? (
          <LoadingState />
        ) : calls.data.data.length === 0 ? (
          <EmptyState title="No calls here">Contacts with a business phone appear here when drafts are created.</EmptyState>
        ) : (
          <>
            {calls.data.data.map((c) => (
              <CallItem key={c.id} c={c} />
            ))}
            <Pager meta={calls.data.meta} onPage={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CallItem({ c }: { c: OutreachCall }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState(c.notes ?? "");
  const record = useMutation({
    mutationFn: (outcome: CallOutcome | null) => api<OutreachCall>("PATCH", `/v1/outreach/calls/${c.id}`, { body: { outcome, notes } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["outreach-calls"] }),
  });
  return (
    <article aria-label={`Call ${c.companyName}`} className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {c.companyName}{" "}
            <a href={`tel:${c.phone}`} className="text-brand-700 hover:underline">
              {formatPhone(c.phone)}
            </a>
          </p>
          {c.contactName ? (
            <p className="text-sm text-slate-500">
              Ask for {c.contactName}
              {c.contactTitle ? `, ${c.contactTitle}` : ""}
            </p>
          ) : null}
        </div>
        {c.outcome ? <Badge tone={c.outcome === "do_not_call" ? "bad" : "good"}>{OUTCOMES[c.outcome]}</Badge> : <Badge>not called</Badge>}
      </div>
      <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-3 font-sans text-sm">{c.talkingPoints}</pre>
      <textarea aria-label="Notes" placeholder="Notes" rows={2} className="mt-2 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          aria-label={`Outcome for ${c.companyName}`}
          className={control}
          value={c.outcome ?? ""}
          disabled={record.isPending}
          onChange={(e) => record.mutate((e.target.value || null) as CallOutcome | null)}
        >
          <option value="">Not called</option>
          {Object.entries(OUTCOMES).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {c.calledBy ? <span className="text-xs text-slate-500">by {c.calledBy}</span> : null}
        {record.isError ? <span role="alert" className="text-sm text-red-700">Couldn't save.</span> : null}
      </div>
    </article>
  );
}
