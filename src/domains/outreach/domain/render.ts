/** A job a draft is about (snapshot taken when the draft is created). */
export interface DraftJob {
  id: string;
  title: string;
  city: string | null;
  state: string | null;
  postedOn: string | null;
  url: string;
}

/** Merge fields available in subjects and bodies. */
export const MERGE_FIELDS = [
  "first_name",
  "name",
  "company",
  "job_title",
  "job_titles",
  "city",
  "location",
  "posted_date",
  "personal_paragraph",
  "media_kit_link",
  "sender_name",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

const FIELD = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Merge fields a template uses that do not exist. */
export function unknownFields(template: string): string[] {
  const known = new Set<string>(MERGE_FIELDS);
  return [...new Set([...template.matchAll(FIELD)].map((m) => m[1]).filter((f) => !known.has(f)))];
}

const location = (j: DraftJob) => [j.city, j.state].filter(Boolean).join(", ");

const day = (d: string | null) =>
  d
    ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
    : "";

/** Merge values for one draft. */
export function mergeValues(v: {
  contactName: string | null;
  companyName: string;
  jobs: DraftJob[];
  personalParagraph: string | null;
  mediaKitLink: string;
  senderName: string;
}): Record<MergeField, string> {
  const first = v.jobs[0];
  const titles = [...new Set(v.jobs.map((j) => j.title))];
  const joined =
    titles.length <= 2 ? titles.join(" and ") : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
  return {
    first_name: v.contactName?.split(/\s+/)[0] ?? "there",
    name: v.contactName ?? "there",
    company: v.companyName,
    job_title: first?.title ?? "",
    job_titles: joined,
    city: first?.city ?? "",
    location: first ? location(first) : "",
    posted_date: day(first?.postedOn ?? null),
    personal_paragraph: v.personalParagraph ?? "",
    media_kit_link: v.mediaKitLink,
    sender_name: v.senderName,
  };
}

/** Fills merge fields; blank lines left by an empty field (e.g. no personal paragraph) collapse to one. */
export function renderTemplate(template: string, values: Record<string, string>): string {
  return template
    .replace(FIELD, (_m, f: string) => values[f] ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Why we are writing, in the recipient's terms (CAN-SPAM: the email must say why it was sent). */
export function reasonLine(companyName: string, jobs: DraftJob[]): string {
  const first = jobs[0];
  if (!first) return `You're receiving this because ${companyName} is hiring.`;
  const where = location(first) ? ` in ${location(first)}` : "";
  return jobs.length === 1
    ? `You're receiving this because ${companyName} posted an opening for "${first.title}"${where}.`
    : `You're receiving this because ${companyName} posted ${jobs.length} warehouse openings, including "${first.title}"${where}.`;
}

/**
 * The footer every email carries, whatever the template or an editor says: who sent it, warehousejobs.com's postal
 * address, why it was sent, and a one-click unsubscribe link.
 */
export function footer(f: {
  senderName: string;
  postalAddress: string;
  reason: string;
  unsubscribeUrl: string;
}): string {
  return [
    "--",
    `${f.senderName}, WarehouseJobs.com`,
    f.postalAddress,
    "",
    f.reason,
    `Unsubscribe: ${f.unsubscribeUrl}`,
  ].join("\n");
}

export function fullText(body: string, foot: string): string {
  return `${body.trim()}\n\n${foot}`;
}
