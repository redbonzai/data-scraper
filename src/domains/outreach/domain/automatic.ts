/**
 * Automatic mode (plan.md Task 5.6). Pure rules: when a campaign may switch to automatic, and who counts as a
 * person approving a draft.
 */

/** `reviewedBy` of drafts the system approved in automatic mode. Never a real admin's email. */
export const AUTOMATIC_REVIEWER = "system:automatic";

export const approvedByPerson = (reviewedBy: string | null): boolean =>
  !!reviewedBy && reviewedBy !== AUTOMATIC_REVIEWER;

export interface OutcomeStats {
  sent: number;
  bounced: number;
  replied: number;
  unsubscribed: number;
}

export interface ReadinessFacts {
  status: "draft" | "active" | "paused";
  mode: "approval" | "automatic";
  personApprovedSends: number;
  minApprovedSends: number;
  stats: OutcomeStats;
  bouncePauseRate: number;
  sendingEnabled: boolean;
  mailboxConnected: boolean;
}

export interface Readiness {
  ready: boolean;
  /** Why it can't switch yet, in words an admin can act on. Empty when ready. */
  reasons: string[];
  personApprovedSends: number;
  minApprovedSends: number;
  /** Shares of sent emails (0–1), or null before anything was sent. */
  rates: { bounce: number | null; reply: number | null; unsubscribe: number | null };
  stats: OutcomeStats;
}

const share = (n: number, of: number) => (of > 0 ? n / of : null);

export function automaticReadiness(f: ReadinessFacts): Readiness {
  const reasons: string[] = [];
  if (f.mode === "automatic") reasons.push("It is already in automatic mode");
  if (f.status !== "active") reasons.push("Activate the campaign first");
  if (f.personApprovedSends < f.minApprovedSends)
    reasons.push(
      `It needs ${f.minApprovedSends} emails approved by a person and sent; it has ${f.personApprovedSends}`,
    );
  const bounce = share(f.stats.bounced, f.stats.sent);
  if (bounce !== null && bounce > f.bouncePauseRate)
    reasons.push(
      `Bounces are ${(bounce * 100).toFixed(1)}% of sends, over the ${(f.bouncePauseRate * 100).toFixed(0)}% limit`,
    );
  if (!f.sendingEnabled) reasons.push("Sending is switched off (outreach.gmail.enabled)");
  if (!f.mailboxConnected) reasons.push("The sender's mailbox isn't connected");
  return {
    ready: reasons.length === 0,
    reasons,
    personApprovedSends: f.personApprovedSends,
    minApprovedSends: f.minApprovedSends,
    rates: {
      bounce,
      reply: share(f.stats.replied, f.stats.sent),
      unsubscribe: share(f.stats.unsubscribed, f.stats.sent),
    },
    stats: f.stats,
  };
}
