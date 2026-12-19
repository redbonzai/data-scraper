/**
 * What a new message in a sender's inbox means for outreach. Pure: works on the headers Gmail returns.
 *  - bounce: a delivery failure from a mail server (mailer-daemon / postmaster, or X-Failed-Recipients)
 *  - auto_reply: an automatic answer (out of office, auto-submitted, precedence bulk/auto_reply); not a reply
 *  - reply: a person answered
 */

export type IncomingKind = "bounce" | "auto_reply" | "reply";

export interface IncomingHeaders {
  from: string | null;
  subject: string | null;
  autoSubmitted: string | null;
  precedence: string | null;
  failedRecipients: string | null;
  contentType: string | null;
}

const BOUNCE_SENDERS = /(^|[<\s"])(mailer-daemon|postmaster|mail-daemon|mail delivery subsystem)[@\s>"]/i;
const AUTO_SUBJECT = /^(auto(matic)?[ -]?reply|out of (the )?office|ooo\b|away from)/i;

export function classifyIncoming(h: IncomingHeaders): IncomingKind {
  if (h.failedRecipients?.trim()) return "bounce";
  if (h.contentType && /multipart\/report;.*report-type="?delivery-status/i.test(h.contentType))
    return "bounce";
  if (h.from && BOUNCE_SENDERS.test(` ${h.from}`)) return "bounce";
  if (h.autoSubmitted && h.autoSubmitted.trim().toLowerCase() !== "no") return "auto_reply";
  if (h.precedence && /^(bulk|auto_reply|junk|list)$/i.test(h.precedence.trim())) return "auto_reply";
  if (h.subject && AUTO_SUBJECT.test(h.subject.trim())) return "auto_reply";
  return "reply";
}

/** The bare email address in a From/To header value, lower-cased. */
export function addressOf(header: string | null): string | null {
  if (!header) return null;
  const m = /<([^>]+)>/.exec(header) ?? /([^\s<>"]+@[^\s<>"]+)/.exec(header);
  return m?.[1]?.trim().toLowerCase() ?? null;
}

/** First address listed in X-Failed-Recipients. */
export const failedRecipient = (v: string | null): string | null =>
  v
    ? (v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .find((s) => s.includes("@")) ?? null)
    : null;

/** Pause a campaign when bounces exceed the rate, once it has sent enough to judge. */
export const bounceRateExceeded = (sent: number, bounced: number, rate: number, minSent: number): boolean =>
  sent >= minSent && bounced / sent > rate;
