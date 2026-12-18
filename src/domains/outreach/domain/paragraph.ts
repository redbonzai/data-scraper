import type { DraftJob } from "./render.js";

export const PARAGRAPH_MAX_CHARS = 450;

/** What Claude is told: write about these jobs, using only this sales copy. */
export function paragraphPrompt(p: {
  companyName: string;
  contactName: string | null;
  jobs: DraftJob[];
  excerpts: string[];
  salesCopy: string;
}) {
  const jobs = p.jobs
    .map(
      (j, i) =>
        `- ${j.title}${j.city ? ` (${[j.city, j.state].filter(Boolean).join(", ")})` : ""}${p.excerpts[i] ? `: ${p.excerpts[i].slice(0, 400)}` : ""}`,
    )
    .join("\n");
  return {
    system:
      "You write one short paragraph for a one-to-one business email from WarehouseJobs.com to an employer that is hiring. " +
      "Write 2 or 3 plain sentences, under 70 words, in a warm, direct, professional tone. Mention their specific opening (role and place) " +
      "and say how WarehouseJobs.com helps fill it. Use only facts from the job details and the sales copy you are given: invent no numbers, " +
      "names, prices, guarantees or claims. No greeting, no sign-off, no links, no email addresses, no phone numbers, no placeholders. " +
      "Reply with the paragraph only.",
    prompt: `Company: ${p.companyName}\nRecipient: ${p.contactName ?? "the hiring team"}\n\nTheir openings:\n${jobs}\n\nWhat WarehouseJobs.com offers (the only claims you may make):\n${p.salesCopy}`,
  };
}

/**
 * Accepts Claude's paragraph only when it is short, plain and safe to send: no links, addresses, phone numbers,
 * placeholders, greetings or sign-offs, and no numbers that are not in the sources. Returns the cleaned text or null.
 */
export function acceptParagraph(raw: string, sources: string): string | null {
  const t = raw
    .trim()
    .replace(/^["“]|["”]$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length < 40 || t.length > PARAGRAPH_MAX_CHARS) return null;
  if (/https?:\/\/|www\.|@|\{\{|\[|\]/i.test(t)) return null;
  if (/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/.test(t)) return null;
  if (/^(hi|hello|dear|hey)\b/i.test(t) || /\b(best regards|sincerely|cheers)\b/i.test(t)) return null;
  const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 4) return null;
  for (const n of t.match(/\d[\d,.%]*/g) ?? []) if (!sources.includes(n.replace(/[.,]$/, ""))) return null;
  return t;
}

/** Plain talking points for a phone call (no AI): who, which jobs, what to offer. */
export function talkingPoints(companyName: string, jobs: DraftJob[], salesCopy: string): string {
  const list = jobs
    .slice(0, 5)
    .map(
      (j) =>
        `• ${j.title}${j.city ? `, ${[j.city, j.state].filter(Boolean).join(", ")}` : ""}${j.postedOn ? ` (posted ${j.postedOn})` : ""}`,
    )
    .join("\n");
  const pitch = salesCopy
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(" ");
  return `${companyName} is hiring:\n${list}${jobs.length > 5 ? `\n• …and ${jobs.length - 5} more` : ""}\n\nOffer: ${pitch}`;
}
