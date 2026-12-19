/** The daily summary a sender gets from their own mailbox (plan.md Task 5.6). Pure text, no tracking. */

export interface SummaryLine {
  sent: number;
  replied: number;
  unsubscribed: number;
  bounced: number;
}

export interface CampaignSummary extends SummaryLine {
  name: string;
  mode: "approval" | "automatic";
  pending: number;
  /** Per variant while the A/B test runs; null after it ended. */
  variants: { A: SummaryLine; B: SummaryLine } | null;
}

export const hasActivity = (c: SummaryLine) => c.sent + c.replied + c.unsubscribed + c.bounced > 0;

const line = (l: SummaryLine) =>
  `${l.sent} sent, ${l.replied} ${l.replied === 1 ? "reply" : "replies"}, ${l.unsubscribed} unsubscribed, ${l.bounced} bounced`;

export function summaryText(p: {
  day: string;
  mailbox: string;
  appUrl: string;
  campaigns: CampaignSummary[];
}): { subject: string; text: string } {
  const total = p.campaigns.reduce<SummaryLine>(
    (t, c) => ({
      sent: t.sent + c.sent,
      replied: t.replied + c.replied,
      unsubscribed: t.unsubscribed + c.unsubscribed,
      bounced: t.bounced + c.bounced,
    }),
    { sent: 0, replied: 0, unsubscribed: 0, bounced: 0 },
  );
  const blocks = p.campaigns.map((c) => {
    const rows = [
      `${c.name} (${c.mode === "automatic" ? "automatic" : "you approve each email"})`,
      `  Today: ${line(c)}`,
    ];
    if (c.variants) {
      rows.push(
        `  A, template only: ${line(c.variants.A)}`,
        `  B, with personal paragraph: ${line(c.variants.B)}`,
      );
    }
    if (c.pending) rows.push(`  Waiting for your approval: ${c.pending}`);
    return rows.join("\n");
  });
  return {
    subject: `Lead Engine today: ${total.sent} sent, ${total.replied} ${total.replied === 1 ? "reply" : "replies"}`,
    text: [
      `Outreach from ${p.mailbox} on ${p.day}:`,
      "",
      ...blocks.flatMap((b) => [b, ""]),
      `Replies are in this inbox. Campaigns and results: ${p.appUrl}/outreach`,
      "",
      "Sent by Lead Engine once a day to the mailbox that sends outreach.",
    ].join("\n"),
  };
}
