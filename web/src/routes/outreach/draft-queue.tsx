import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, formatDay } from "@/lib/format";
import { useMe } from "@/lib/auth";
import type { OutreachDraft, OutreachDraftStatus, Paginated } from "@/lib/types";

const control = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";
const SOURCES: Record<string, string> = { posting: "the posting", site: "the company site", enrichment: "Apollo", inbox: "the company inbox" };
type Review = { approved: number; rejected: number; cancelled: number; skipped: number };

export function DraftQueue() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<OutreachDraftStatus>("pending");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const drafts = useQuery({
    queryKey: ["outreach-drafts", status, page],
    queryFn: () => api<Paginated<OutreachDraft>>("GET", "/v1/outreach/drafts", { query: { status, page, pageSize: 20 } }),
    placeholderData: (prev) => prev,
  });
  const review = useMutation({
    mutationFn: (v: { decision: "approve" | "reject"; ids: string[]; reason?: string }) => api<Review>("POST", "/v1/outreach/drafts/review", { body: v }),
    onSuccess: () => {
      setSelected(new Set());
      void qc.invalidateQueries({ queryKey: ["outreach-drafts"] });
      void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
    },
  });
  const toggle = (id: string) => setSelected((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Status"
            className={control}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as OutreachDraftStatus);
              setPage(1);
              setSelected(new Set());
            }}
          >
            <option value="pending">Waiting for approval</option>
            <option value="approved">Approved, waiting to send</option>
            <option value="sending">Sending</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
          {status === "pending" && selected.size ? (
            <>
              <Button onClick={() => review.mutate({ decision: "approve", ids: [...selected] })} disabled={review.isPending}>
                Approve {selected.size}
              </Button>
              <Button variant="secondary" onClick={() => review.mutate({ decision: "reject", ids: [...selected] })} disabled={review.isPending}>
                Reject {selected.size}
              </Button>
            </>
          ) : null}
        </div>
        {review.isSuccess ? (
          <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
            {review.data.approved} approved, {review.data.rejected} rejected
            {review.data.cancelled ? `, ${review.data.cancelled} cancelled (now on the do-not-contact list)` : ""}.
          </p>
        ) : null}
        {review.isError ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {review.error instanceof ApiError ? review.error.message : "Couldn't review the drafts."}
          </p>
        ) : null}
        {drafts.isError ? (
          <ErrorState error={drafts.error} onRetry={() => void drafts.refetch()} />
        ) : drafts.isPending ? (
          <LoadingState />
        ) : drafts.data.data.length === 0 ? (
          <EmptyState title="Nothing here">Create drafts from an active campaign.</EmptyState>
        ) : (
          <>
            {drafts.data.data.map((d) => (
              <DraftItem key={d.id} d={d} checked={selected.has(d.id)} onCheck={() => toggle(d.id)} onReview={(decision, reason) => review.mutate({ decision, ids: [d.id], ...(reason ? { reason } : {}) })} />
            ))}
            <Pager meta={drafts.data.meta} onPage={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ComplaintButton({ id, email }: { id: string; email: string }) {
  const qc = useQueryClient();
  const complain = useMutation({
    mutationFn: () => api<void>("POST", `/v1/outreach/drafts/${id}/complaint`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["outreach-drafts"] });
      void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
    },
  });
  return (
    <div className="mt-2 text-sm">
      <Button
        size="sm"
        variant="secondary"
        disabled={complain.isPending}
        onClick={() => {
          if (window.confirm(`Record a spam complaint from ${email}? The address goes on the do-not-contact list and the campaign is paused.`)) complain.mutate();
        }}
      >
        Record spam complaint
      </Button>
      {complain.isError ? <span role="alert" className="ml-2 text-red-700">{complain.error instanceof ApiError ? complain.error.message : "Couldn't record it."}</span> : null}
    </div>
  );
}

function DraftItem({ d, checked, onCheck, onReview }: { d: OutreachDraft; checked: boolean; onCheck: () => void; onReview: (decision: "approve" | "reject", reason?: string) => void }) {
  const qc = useQueryClient();
  const superAdmin = useMe().user.superAdmin;
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(d.subject);
  const [body, setBody] = useState(d.body);
  const save = useMutation({
    mutationFn: () => api<OutreachDraft>("PATCH", `/v1/outreach/drafts/${d.id}`, { body: { subject, body } }),
    onSuccess: () => {
      setEditing(false);
      void qc.invalidateQueries({ queryKey: ["outreach-drafts"] });
    },
  });
  const pending = d.status === "pending";
  return (
    <article aria-label={`Draft to ${d.contactEmail}`} className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          {pending ? <input type="checkbox" aria-label={`Select ${d.contactEmail}`} checked={checked} onChange={onCheck} className="mt-1.5" /> : null}
          <div>
            <p className="font-medium">
              {d.contactName ? `${d.contactName} <${d.contactEmail}>` : d.contactEmail}
              {d.contactTitle ? <span className="font-normal text-slate-500">, {d.contactTitle}</span> : null}
            </p>
            <p className="text-sm text-slate-500">
              {d.companyName} · contact from {SOURCES[d.contactSource] ?? d.contactSource} · {d.campaignName}
            </p>
            <ul className="mt-1 text-sm">
              {d.jobs.map((j) => (
                <li key={j.id}>
                  <a href={j.url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                    {j.title}
                  </a>
                  <span className="text-slate-500">
                    {[j.city, j.state].filter(Boolean).length ? ` · ${[j.city, j.state].filter(Boolean).join(", ")}` : ""}
                    {j.postedOn ? ` · posted ${formatDay(j.postedOn)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone="brand">Variant {d.variant}</Badge>
          {d.paragraphFallback ? <Badge tone="warn">no personal paragraph</Badge> : null}
          {d.sentAt ? <Badge tone="good">sent {formatDateTime(d.sentAt)}</Badge> : null}
          {d.repliedAt ? <Badge tone="good">replied</Badge> : null}
          {d.bouncedAt ? <Badge tone="bad">bounced</Badge> : null}
          {d.complainedAt ? <Badge tone="bad">complaint</Badge> : null}
          {d.unsubscribedAt ? <Badge tone="bad">unsubscribed</Badge> : null}
          {d.mediaKitClicks ? <Badge tone="good">media kit opened</Badge> : null}
          {d.rejectReason ? <Badge>{d.rejectReason}</Badge> : null}
        </div>
      </div>
      {d.lastError && (d.status === "failed" || d.status === "cancelled" || d.status === "approved") ? (
        <p className="mt-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
          <span className="font-medium">{d.status === "approved" ? "Not sent yet:" : "Not sent:"}</span> {d.lastError}
        </p>
      ) : null}
      {editing ? (
        <form
          className="mt-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <input aria-label="Subject" className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea aria-label="Body" rows={10} className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono text-sm" value={body} onChange={(e) => setBody(e.target.value)} />
          <p className="text-xs text-slate-500">The footer with the postal address and unsubscribe link is added on sending.</p>
          {save.isError ? <p role="alert" className="text-sm text-red-700">{save.error instanceof ApiError ? save.error.message : "Couldn't save."}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={save.isPending}>
              Save
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-2 rounded bg-slate-50 p-3 text-sm">
          <p className="font-medium">Subject: {d.subject}</p>
          <pre className="mt-2 whitespace-pre-wrap font-sans">{d.text}</pre>
        </div>
      )}
      {d.sentAt && !d.complainedAt && superAdmin ? <ComplaintButton id={d.id} email={d.contactEmail} /> : null}
      {pending && !editing ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={() => onReview("approve")}>
            Approve
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onReview("reject", window.prompt("Why reject it? (optional)") ?? undefined)}>
            Reject
          </Button>
        </div>
      ) : null}
    </article>
  );
}
