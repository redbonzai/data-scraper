import { getDomain } from "tldts";
import { type Finding, type PageContext } from "./finding.js";
import { around, type HtmlDocument } from "./html-document.js";

const TITLE_SEPARATORS = /\s+[|–—:•·]\s+|\s+-\s+/;
const GENERIC_SEGMENTS =
  /^(home|homepage|welcome|contact( us)?|about( us)?|careers?|jobs|official site|official website)$/i;

/** "acme-logistics.com" → "Acme Logistics". */
export function nameFromDomain(domain: string): string {
  const label = (getDomain(domain) ?? domain).split(".")[0] ?? domain;
  return label
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** Company name candidates: og:site_name, application-name, then the <title> segment that looks most like the domain. */
export function extractCompanyName(doc: HtmlDocument, ctx: PageContext): Finding[] {
  const out: Finding[] = [];
  const site = doc.meta.get("og:site_name") ?? doc.meta.get("application-name");
  if (site && site.length <= 80)
    out.push({
      kind: "company_name",
      value: site.trim(),
      confidence: 0.85,
      evidence: `og:site_name ${site}`,
      method: "meta",
    });
  if (doc.title && ["home", "about", "contact"].includes(ctx.pageType)) {
    const label = (getDomain(ctx.siteDomain) ?? ctx.siteDomain).split(".")[0].replace(/[^a-z0-9]/g, "");
    const parts = doc.title
      .split(TITLE_SEPARATORS)
      .map((p) => p.trim())
      .filter((p) => p && !GENERIC_SEGMENTS.test(p));
    const scored = parts
      .map((p) => {
        const flat = p.toLowerCase().replace(/[^a-z0-9]/g, "");
        const overlap = label.length >= 3 && (flat.includes(label) || label.includes(flat)) ? 1 : 0;
        return { p, score: overlap * 2 + (p.length <= 50 ? 1 : 0) };
      })
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (best && best.score >= 2)
      out.push({
        kind: "company_name",
        value: best.p,
        confidence: ctx.pageType === "contact" ? 0.7 : 0.75,
        evidence: `<title> ${doc.title}`.slice(0, 200),
        method: "title",
      });
  }
  return out;
}

export function extractDescription(doc: HtmlDocument): Finding[] {
  const d = doc.meta.get("og:description") ?? doc.meta.get("description");
  return d && d.length >= 20
    ? [
        {
          kind: "description",
          value: d.slice(0, 1000),
          confidence: 0.7,
          evidence: d.slice(0, 200),
          method: "meta",
        },
      ]
    : [];
}

// ── Hiring signals ──────────────────────────────────────────────────────────

const ROLE_WORDS =
  /\b(forklift|warehouse|picker|packer|pick(er)?\/pack(er)?|loader|unloader|material handler|order selector|driver|cdl|operator|associate|supervisor|manager|technician|mechanic|clerk|shipping|receiving|dispatcher|lead|coordinator|inventory|fulfillment|logistics|laborer|general labor|assembler|production)\b/i;
const NOT_A_JOB =
  /\b(apply|search|view all|see all|benefits|culture|our team|login|sign in|privacy|cookie|blog|news|faq|equal opportunity|eeo)\b/i;

/** Job titles: headings and links that name a role, on careers pages only (JSON-LD JobPosting is handled separately). */
export function extractJobTitles(doc: HtmlDocument, ctx: PageContext): Finding[] {
  if (ctx.pageType !== "careers") return [];
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const el of doc.root.querySelectorAll(
    "h1, h2, h3, h4, h5, a, li, td, strong, span.job-title, .job-title",
  )) {
    const t = el.text.replace(/\s+/g, " ").trim();
    if (t.length < 5 || t.length > 70 || !ROLE_WORDS.test(t) || NOT_A_JOB.test(t) || t.split(" ").length > 9)
      continue;
    if (/[.!?]$/.test(t)) continue; // sentences, not titles
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: "job_title", value: t, confidence: 0.6, evidence: t, method: "text" });
  }
  return out.slice(0, 50);
}

// ── Segment hints ───────────────────────────────────────────────────────────

const STAFFING =
  /\b(staffing (agency|firm|company|services|solutions)|temp(orary)? (staffing|agency|labor)|employment agency|recruiting (firm|agency)|workforce solutions|temp[- ]to[- ]hire|direct hire placement|light industrial staffing|we place (workers|candidates|talent))\b/i;

export function extractSegmentHints(doc: HtmlDocument): Finding[] {
  const m = STAFFING.exec(doc.text) ?? STAFFING.exec(doc.title ?? "");
  if (!m) return [];
  const source = STAFFING.exec(doc.text) ? doc.text : (doc.title ?? "");
  return [
    {
      kind: "segment_hint",
      value: "staffing_agency",
      confidence: 0.8,
      evidence: around(source, m.index, m.index + m[0].length),
      method: "text",
    },
  ];
}
