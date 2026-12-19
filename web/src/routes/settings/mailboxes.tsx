import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { OutreachMailbox, OutreachMailboxes, OutreachSender } from "@/lib/types";

/** Messages for the `error=` the API puts on the redirect back from Google. */
const CONNECT_ERRORS: Record<string, string> = {
  expired: "The connection took too long or was started in another window. Try again.",
  denied: "Google sign-in was cancelled, so nothing was connected.",
  failed: "Google didn't complete the connection. Try again; if it keeps failing, check the Google OAuth client.",
  wrong_account: "You signed in to a different Google account. Sign in to the mailbox you're connecting.",
  missing_permission: "Sending wasn't allowed on Google's consent screen. Connect again and allow both permissions.",
};

const STATUS: Record<OutreachMailbox["status"], { label: string; tone: "good" | "warn" | "neutral" }> = {
  connected: { label: "Connected", tone: "good" },
  needs_reconnect: { label: "Connect again", tone: "warn" },
  disconnected: { label: "Not connected", tone: "neutral" },
};

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function MailboxesPage({ connected, error }: { connected?: string; error?: string }) {
  const q = useQuery({ queryKey: ["outreach-mailboxes"], queryFn: () => api<OutreachMailboxes>("GET", "/v1/outreach/mailboxes") });
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Outreach email goes out from each sender's own mailbox, and replies land there. The mailbox's owner connects it once by signing in to Google;
        Lead Engine can then send email and read replies and bounces, nothing else. Disconnecting removes that access.
      </p>
      {connected ? (
        <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
          {connected} is connected.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          {CONNECT_ERRORS[error] ?? "The mailbox couldn't be connected. Try again."}
        </p>
      ) : null}
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        <LoadingState />
      ) : (
        <>
          {!q.data.sendingEnabled ? (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Sending is switched off (<code>outreach.gmail.enabled</code> in providers.yaml). Approved emails wait until it's on. Connect the mailboxes and
              send a test email first.
            </p>
          ) : null}
          {q.data.fake ? (
            <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">Fake Gmail is on (GMAIL_FAKE): connecting skips Google and nothing is really sent.</p>
          ) : null}
          {q.data.senders.length === 0 ? (
            <EmptyState title="No senders configured">Add senders to outreach.senders in the project config, then reload the project.</EmptyState>
          ) : (
            q.data.senders.map((s) => <SenderCard key={s.email} s={s} />)
          )}
        </>
      )}
    </div>
  );
}

function SenderCard({ s }: { s: OutreachSender }) {
  const qc = useQueryClient();
  const m = s.mailbox;
  const status = STATUS[m?.status ?? "disconnected"];
  const refresh = () => void qc.invalidateQueries({ queryKey: ["outreach-mailboxes"] });
  const disconnect = useMutation({ mutationFn: (id: string) => api<OutreachMailbox>("POST", `/v1/outreach/mailboxes/${id}/disconnect`), onSuccess: refresh });
  const test = useMutation({ mutationFn: (id: string) => api<{ to: string }>("POST", `/v1/outreach/mailboxes/${id}/test`), onSuccess: refresh });
  const connectHref = `/api/v1/outreach/mailboxes/connect?email=${encodeURIComponent(s.email)}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {s.name} &lt;{s.email}&gt; <Badge tone={status.tone}>{status.label}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-slate-600">
          Used by {s.projects.join(", ")}.
          {m?.connectedAt ? ` Connected by ${m.connectedBy ?? "someone"} on ${formatDateTime(m.connectedAt)}.` : ""}
          {m?.lastSentAt ? ` Last email sent ${formatDateTime(m.lastSentAt)}.` : ""}
          {m?.lastSyncAt ? ` Replies last checked ${formatDateTime(m.lastSyncAt)}.` : ""}
          {m?.lastSummaryDay ? ` Last daily summary sent for ${m.lastSummaryDay}.` : ""}
        </p>
        {m?.lastError ? (
          <p className="rounded-md bg-amber-50 p-2 text-amber-900">
            <span className="font-medium">Last problem:</span> {m.lastError}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {m?.status === "connected" ? (
            <>
              <Button onClick={() => test.mutate(m.id)} disabled={test.isPending}>
                Send me a test email
              </Button>
              <Button
                variant="secondary"
                disabled={disconnect.isPending}
                onClick={() => {
                  if (window.confirm(`Disconnect ${s.email}? Approved emails from it will wait until it's connected again.`)) disconnect.mutate(m.id);
                }}
              >
                Disconnect
              </Button>
            </>
          ) : (
            // A full page navigation: the API redirects to Google, which returns to the API, which returns here.
            <a href={connectHref} className="inline-flex h-9 items-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
              {m?.status === "needs_reconnect" ? "Connect again" : "Connect mailbox"}
            </a>
          )}
        </div>
        <p className="text-xs text-slate-500">Sign in to Google as {s.email} when asked. Only that mailbox can be connected here.</p>
        {test.isSuccess ? (
          <p role="status" className="text-green-800">
            Test email sent to {test.data.to}. Check that inbox.
          </p>
        ) : null}
        {test.isError ? (
          <p role="alert" className="text-red-700">
            {message(test.error, "The test email couldn't be sent.")}
          </p>
        ) : null}
        {disconnect.isError ? (
          <p role="alert" className="text-red-700">
            {message(disconnect.error, "Couldn't disconnect.")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
