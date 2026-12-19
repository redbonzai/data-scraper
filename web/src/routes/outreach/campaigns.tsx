import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { useMe } from "@/lib/auth";
import type {
  OutreachAutomaticReadiness,
  OutreachCampaign,
  OutreachCampaignInput,
  OutreachGeneration,
  OutreachResults,
} from "@/lib/types";
import { useProjectPicker } from "@/lib/use-project";

const control = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const FIELDS =
  "{{first_name}} {{name}} {{company}} {{job_title}} {{job_titles}} {{city}} {{location}} {{posted_date}} {{personal_paragraph}} {{media_kit_link}} {{sender_name}}";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const BLANK: OutreachCampaignInput = {
  name: "",
  senderEmail: "bstaley@warehousejobs.com",
  subjectTemplate: "Your {{job_title}} opening in {{city}}",
  bodyTemplate:
    "Hi {{first_name}},\n\n{{personal_paragraph}}\n\nOur media kit: {{media_kit_link}}\n\n{{sender_name}}",
  salesCopy: "",
  mediaKitUrl: "",
  dailyCap: 25,
  sendDays: [1, 2, 3, 4, 5],
  sendStartHour: 9,
  sendEndHour: 16,
};

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const pct = (r: number | null) => (r === null ? "—" : `${(r * 100).toFixed(1)}%`);

export function Campaigns() {
  const { slug } = useProjectPicker();
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["outreach-campaigns", slug],
    queryFn: () =>
      api<OutreachCampaign[]>("GET", "/v1/outreach/campaigns", { query: { projectSlug: slug! } }),
    enabled: !!slug,
    // While drafts are being created in the background, check every few seconds for the result.
    refetchInterval: (q) =>
      q.state.data?.some((c) => c.generation?.status === "queued" || c.generation?.status === "running")
        ? 3000
        : false,
  });
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (list.isPending) return <LoadingState />;
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {creating ? null : <Button onClick={() => setCreating(true)}>New campaign</Button>}
      </div>
      {creating && slug ? <CampaignForm projectSlug={slug} onDone={() => setCreating(false)} /> : null}
      {list.data.length === 0 && !creating ? (
        <EmptyState title="No campaigns yet">
          Create one with your email template, sales copy and media kit link.
        </EmptyState>
      ) : (
        list.data.map((c) => <CampaignCard key={c.id} c={c} />)
      )}
    </div>
  );
}

function CampaignForm({
  projectSlug,
  onDone,
  initial,
}: {
  projectSlug: string;
  onDone: () => void;
  initial?: OutreachCampaign;
}) {
  const qc = useQueryClient();
  const [v, setV] = useState<OutreachCampaignInput>(initial ?? BLANK);
  const set = (k: keyof OutreachCampaignInput) => (e: { target: { value: string } }) =>
    setV((s) => ({
      ...s,
      [k]: ["dailyCap", "sendStartHour", "sendEndHour"].includes(k) ? Number(e.target.value) : e.target.value,
    }));
  const save = useMutation({
    mutationFn: () =>
      initial
        ? api<OutreachCampaign>("PATCH", `/v1/outreach/campaigns/${initial.id}`, { body: v })
        : api<OutreachCampaign>("POST", "/v1/outreach/campaigns", { body: { projectSlug, ...v } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
      onDone();
    },
  });
  const field = (k: keyof OutreachCampaignInput, label: string, input: ReactNode) => (
    <label key={k} className="block text-sm">
      <span className="font-medium">{label}</span>
      {input}
    </label>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{initial ? `Edit ${initial.name}` : "New campaign"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {field(
            "name",
            "Name",
            <input required className={control} value={v.name} onChange={set("name")} />,
          )}
          {field(
            "senderEmail",
            "Send from",
            <select className={control} value={v.senderEmail} onChange={set("senderEmail")}>
              <option value="bstaley@warehousejobs.com">bstaley@warehousejobs.com</option>
              <option value="support@warehousejobs.com">support@warehousejobs.com</option>
            </select>,
          )}
          <div className="md:col-span-2">
            {field(
              "subjectTemplate",
              "Subject",
              <input
                required
                className={control}
                value={v.subjectTemplate}
                onChange={set("subjectTemplate")}
              />,
            )}
          </div>
          <div className="md:col-span-2">
            {field(
              "bodyTemplate",
              "Email template",
              <textarea
                required
                rows={8}
                className={`${control} font-mono`}
                value={v.bodyTemplate}
                onChange={set("bodyTemplate")}
              />,
            )}
            <p className="mt-1 text-xs text-slate-500">
              Merge fields: {FIELDS}. The footer (postal address, reason, unsubscribe link) is added to every
              email.
            </p>
          </div>
          <div className="md:col-span-2">
            {field(
              "salesCopy",
              "Sales copy",
              <textarea rows={4} className={control} value={v.salesCopy} onChange={set("salesCopy")} />,
            )}
            <p className="mt-1 text-xs text-slate-500">
              The only claims Claude may make in the personal paragraph (variant B).
            </p>
          </div>
          {field(
            "mediaKitUrl",
            "Media kit link (https)",
            <input
              required
              type="url"
              className={control}
              value={v.mediaKitUrl}
              onChange={set("mediaKitUrl")}
            />,
          )}
          {field(
            "dailyCap",
            "Emails per day",
            <input
              type="number"
              min={1}
              max={200}
              className={control}
              value={v.dailyCap}
              onChange={set("dailyCap")}
            />,
          )}
          <fieldset className="text-sm">
            <legend className="font-medium">Send days</legend>
            <div className="mt-1 flex gap-2">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={v.sendDays.includes(i)}
                    onChange={(e) =>
                      setV((s) => ({
                        ...s,
                        sendDays: e.target.checked
                          ? [...s.sendDays, i].sort()
                          : s.sendDays.filter((x) => x !== i),
                      }))
                    }
                  />
                  {d}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            {field(
              "sendStartHour",
              "From hour",
              <input
                type="number"
                min={0}
                max={23}
                className={control}
                value={v.sendStartHour}
                onChange={set("sendStartHour")}
              />,
            )}
            {field(
              "sendEndHour",
              "To hour",
              <input
                type="number"
                min={1}
                max={24}
                className={control}
                value={v.sendEndHour}
                onChange={set("sendEndHour")}
              />,
            )}
          </div>
          {save.isError ? (
            <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800 md:col-span-2">
              {message(save.error, "Couldn't save the campaign.")}
            </p>
          ) : null}
          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
            <Button type="button" variant="secondary" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function CampaignCard({ c }: { c: OutreachCampaign }) {
  const qc = useQueryClient();
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
  const status = useMutation({
    mutationFn: (to: "activate" | "pause") =>
      api<OutreachCampaign>("POST", `/v1/outreach/campaigns/${c.id}/${to}`),
    onSuccess: refresh,
  });
  const generate = useMutation({
    mutationFn: () => api<OutreachCampaign>("POST", `/v1/outreach/campaigns/${c.id}/drafts`),
    onSuccess: refresh,
  });
  const g = c.generation;
  const busy = g?.status === "queued" || g?.status === "running";
  // When a background run finishes, refresh the approval queue and call list once.
  useEffect(() => {
    if (g?.status === "done") {
      void qc.invalidateQueries({ queryKey: ["outreach-drafts"] });
      void qc.invalidateQueries({ queryKey: ["outreach-calls"] });
    }
  }, [g?.status, g?.finishedAt, qc]);
  const error = status.error ?? generate.error;
  if (editing)
    return <CampaignForm projectSlug={c.projectSlug} initial={c} onDone={() => setEditing(false)} />;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {c.name}{" "}
              <Badge tone={c.status === "active" ? "good" : c.status === "paused" ? "warn" : "neutral"}>
                {c.status}
              </Badge>{" "}
              {c.mode === "automatic" ? (
                <Badge tone="brand">automatic</Badge>
              ) : (
                <Badge>approve each email</Badge>
              )}{" "}
              {c.abTestActive ? (
                <Badge tone="brand">A/B test on</Badge>
              ) : (
                <Badge>Variant {c.abWinner ?? "B"} only</Badge>
              )}
            </h2>
            <p className="text-sm text-slate-500">
              From {c.senderName} &lt;{c.senderEmail}&gt; · up to {c.dailyCap} a day ·{" "}
              {c.sendDays.map((d) => DAYS[d]).join(", ")} {c.sendStartHour}:00–{c.sendEndHour}:00
            </p>
            <p className="text-sm text-slate-600">
              {c.counts.pending} waiting for approval · {c.counts.approved} approved, waiting to send ·{" "}
              {c.counts.rejected} rejected · {c.counts.callsDone} of {c.counts.calls} calls made
            </p>
            <p className="text-sm text-slate-600">
              {c.counts.sent} sent · {c.counts.replied} replied · {c.counts.clicked} opened the media kit ·{" "}
              {c.counts.bounced} bounced · {c.counts.unsubscribed} unsubscribed
              {c.counts.failed ? ` · ${c.counts.failed} failed` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {c.status === "active" ? (
              <>
                <Button onClick={() => generate.mutate()} disabled={generate.isPending || busy}>
                  {busy ? "Creating drafts…" : "Create drafts"}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => status.mutate("pause")}
                  disabled={status.isPending}
                >
                  Pause
                </Button>
              </>
            ) : (
              <Button onClick={() => status.mutate("activate")} disabled={status.isPending}>
                Activate
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button variant="secondary" onClick={() => setShowResults((s) => !s)}>
              {showResults ? "Hide results" : "A/B results"}
            </Button>
          </div>
        </div>
        <AutomaticMode c={c} superAdmin={me.user.superAdmin} />
        {c.status === "paused" && c.pausedReason ? (
          <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            Paused automatically: {c.pausedReason}. Check the bounced or complained-about addresses before
            activating again. Automatic mode was switched off.
          </p>
        ) : null}
        <GenerationStatus g={g} />
        {error ? (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
            {message(error, "That didn't work.")}
          </p>
        ) : null}
        {showResults ? <Results c={c} superAdmin={me.user.superAdmin} /> : null}
      </CardContent>
    </Card>
  );
}

function Results({ c, superAdmin }: { c: OutreachCampaign; superAdmin: boolean }) {
  const qc = useQueryClient();
  const r = useQuery({
    queryKey: ["outreach-results", c.id],
    queryFn: () => api<OutreachResults>("GET", `/v1/outreach/campaigns/${c.id}/results`),
  });
  const end = useMutation({
    mutationFn: (winner: "A" | "B") =>
      api<OutreachCampaign>("POST", `/v1/outreach/campaigns/${c.id}/ab-test/end`, { body: { winner } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
      void qc.invalidateQueries({ queryKey: ["outreach-results", c.id] });
    },
  });
  if (r.isError) return <ErrorState error={r.error} onRetry={() => void r.refetch()} />;
  if (r.isPending) return <LoadingState />;
  const rows: [string, (s: OutreachResults["A"]) => string][] = [
    ["Drafts", (s) => String(s.drafts)],
    ["Sent", (s) => String(s.sent)],
    ["Replied", (s) => String(s.replied)],
    ["Reply rate", (s) => pct(s.replyRate)],
    ["Opened media kit", (s) => String(s.clicked)],
    ["Unsubscribed", (s) => String(s.unsubscribed)],
  ];
  return (
    <div className="rounded-md border border-slate-200 p-3 text-sm">
      <table className="w-full max-w-md">
        <thead>
          <tr className="text-left text-slate-500">
            <th />
            <th>A: template only</th>
            <th>B: + personal paragraph</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label}>
              <td className="pr-3 text-slate-500">{label}</td>
              <td>{f(r.data.A)}</td>
              <td>{f(r.data.B)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-slate-600">
        {r.data.replyRateDifference === null
          ? "No replies to compare yet."
          : `B is ${r.data.replyRateDifference >= 0 ? "ahead" : "behind"} by ${Math.abs(r.data.replyRateDifference)} points.`}{" "}
        {r.data.moreSendsNeeded
          ? `About ${r.data.moreSendsNeeded.toLocaleString()} more sends per variant before the difference is reliable.`
          : null}
        {r.data.moreSendsNeeded === 0 ? "Enough sends to trust the difference." : null}
      </p>
      {superAdmin && r.data.abTestActive ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => end.mutate("A")} disabled={end.isPending}>
            End test: keep A
          </Button>
          <Button size="sm" variant="secondary" onClick={() => end.mutate("B")} disabled={end.isPending}>
            End test: keep B
          </Button>
        </div>
      ) : null}
      {end.isError ? (
        <p role="alert" className="mt-2 text-red-700">
          {message(end.error, "Couldn't end the test.")}
        </p>
      ) : null}
    </div>
  );
}

function GenerationStatus({ g }: { g: OutreachGeneration | null }) {
  if (!g) return null;
  if (g.status === "queued" || g.status === "running")
    return (
      <p role="status" className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">
        Creating drafts in the background… This page updates when it's done.
      </p>
    );
  if (g.status === "failed")
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
        Creating drafts failed{g.error ? `: ${g.error}` : ""}. Drafts made before the failure are kept; try
        again.
      </p>
    );
  const r = g.result;
  if (!r) return null;
  return (
    <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
      Last run ({formatDateTime(g.finishedAt)}): {r.created} new draft{r.created === 1 ? "" : "s"} to approve,{" "}
      {r.calls} added to the call list.
      {Object.entries(r.skipped).map(([reason, n]) => ` ${reason}: ${n}.`)}
      {r.paragraphFallbacks
        ? ` ${r.paragraphFallbacks} variant B draft(s) use the template alone (no personal paragraph).`
        : ""}
      {r.autoApproved ? ` ${r.autoApproved} approved automatically; they go out inside the send window.` : ""}
    </p>
  );
}

const rate = (r: number | null) => (r === null ? "—" : `${(r * 100).toFixed(1)}%`);

/**
 * Automatic mode: a super admin sees the campaign's record before switching on (plan.md Task 5.6); anyone can switch it
 * off, which also returns unsent automatically approved drafts to the approval queue.
 */
function AutomaticMode({ c, superAdmin }: { c: OutreachCampaign; superAdmin: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const readiness = useQuery({
    queryKey: ["outreach-automatic", c.id],
    queryFn: () => api<OutreachAutomaticReadiness>("GET", `/v1/outreach/campaigns/${c.id}/automatic`),
    enabled: open,
  });
  const setMode = useMutation({
    mutationFn: (mode: "approval" | "automatic") =>
      api<{ campaign: OutreachCampaign; draftsBackToQueue: number }>(
        "POST",
        `/v1/outreach/campaigns/${c.id}/mode`,
        { body: { mode } },
      ),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ["outreach-campaigns"] });
      void qc.invalidateQueries({ queryKey: ["outreach-drafts"] });
    },
  });
  const done = setMode.isSuccess ? (
    <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
      {setMode.data.campaign.mode === "automatic"
        ? "Automatic mode is on. New fresh postings are drafted and sent inside the send window."
        : `Back to approval: each email waits for a person.${setMode.data.draftsBackToQueue ? ` ${setMode.data.draftsBackToQueue} unsent draft(s) are back in the approval queue.` : ""}`}
    </p>
  ) : null;
  const failed = setMode.isError ? (
    <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
      {setMode.error instanceof ApiError ? setMode.error.message : "Couldn't change the mode."}
    </p>
  ) : null;

  if (c.mode === "automatic")
    return (
      <div className="space-y-2 rounded-md border border-orange-200 bg-orange-50 p-3 text-sm">
        <p>
          Automatic since {formatDateTime(c.automaticSince)}
          {c.automaticBy ? `, switched on by ${c.automaticBy}` : ""}. New fresh postings are drafted and sent
          without approval, inside the send window and daily cap, after the same checks.
        </p>
        <Button
          size="sm"
          variant="secondary"
          disabled={setMode.isPending}
          onClick={() => {
            if (
              window.confirm(
                "Switch back to approval? Nothing more goes out without a person approving it; unsent automatic drafts go back to the queue.",
              )
            )
              setMode.mutate("approval");
          }}
        >
          Switch back to approval
        </Button>
        {done}
        {failed}
      </div>
    );
  if (!superAdmin || c.status !== "active") return done;
  if (!open)
    return (
      <div className="space-y-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Switch to automatic…
        </Button>
        {done}
      </div>
    );
  const r = readiness.data;
  return (
    <div className="space-y-2 rounded-md border border-slate-200 p-3 text-sm" aria-label="Automatic mode">
      <p className="font-medium">Automatic mode</p>
      <p className="text-slate-600">
        The campaign drafts new fresh postings every half hour and sends them without approval, inside its
        send window and daily cap, after the same checks. You can switch it back to approval at any time.
      </p>
      {readiness.isError ? (
        <ErrorState error={readiness.error} onRetry={() => void readiness.refetch()} />
      ) : !r ? (
        <LoadingState />
      ) : (
        <>
          <table className="max-w-sm">
            <tbody>
              <tr>
                <td className="pr-4 text-slate-500">Emails approved by a person and sent</td>
                <td>
                  {r.personApprovedSends} of {r.minApprovedSends} needed
                </td>
              </tr>
              <tr>
                <td className="pr-4 text-slate-500">Bounce rate</td>
                <td>{rate(r.rates.bounce)}</td>
              </tr>
              <tr>
                <td className="pr-4 text-slate-500">Reply rate</td>
                <td>{rate(r.rates.reply)}</td>
              </tr>
              <tr>
                <td className="pr-4 text-slate-500">Unsubscribe rate</td>
                <td>{rate(r.rates.unsubscribe)}</td>
              </tr>
            </tbody>
          </table>
          {r.reasons.length ? (
            <div className="rounded-md bg-amber-50 p-2 text-amber-900">
              <p className="font-medium">Not ready yet:</p>
              <ul className="list-disc pl-5">
                {r.reasons.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!r.ready || setMode.isPending}
              onClick={() => setMode.mutate("automatic")}
            >
              Switch to automatic
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {failed}
    </div>
  );
}
