import { findPhoneNumbersInText, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { getDomain } from "tldts";
import { clamp01, type Finding, type PageContext } from "./finding.js";
import { around, type HtmlDocument } from "./html-document.js";

// ── Emails ──────────────────────────────────────────────────────────────────

const EMAIL =
  /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}/gi;
/** "jane [at] acme [dot] com", "jane (at) acme.com", "jane at acme dot com" */
const OBFUSCATED =
  /\b([a-z0-9._%+-]{1,64})\s*(?:\[at\]|\(at\)|\{at\}|\s+at\s+)\s*([a-z0-9-]{1,63}(?:\s*(?:\[dot\]|\(dot\)|\{dot\}|\s+dot\s+|\.)\s*[a-z0-9-]{1,63}){1,4})\b/gi;
const JUNK_DOMAINS = new Set([
  "example.com",
  "example.org",
  "domain.com",
  "email.com",
  "yourdomain.com",
  "yoursite.com",
  "company.com",
  "sentry.io",
  "sentry-next.wixpress.com",
  "wixpress.com",
  "wix.com",
  "schema.org",
  "w3.org",
  "godaddy.com",
  "squarespace.com",
  "mysite.com",
  "test.com",
  "sentry.wixpress.com",
]);
const NO_REPLY = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounce[s]?)$/i;
const FILE_LIKE = /\.(png|jpe?g|gif|webp|svg|css|js)$/i;
const FREE_MAIL = new Set([
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "aol.com",
  "icloud.com",
  "live.com",
  "msn.com",
  "comcast.net",
  "att.net",
  "sbcglobal.net",
  "protonmail.com",
]);

/** Role inboxes and what they are for. */
const ROLE_INBOXES: [RegExp, string][] = [
  [/^(hr|jobs?|careers?|recruit(ing|ment|er)?|employment|hiring|talent|apply|staffing|resumes?)$/, "hiring"],
  [/^(sales|quotes?|rfq|estimates?|bids?|business|bd|partners?)$/, "sales"],
  [
    /^(info|information|contact|contactus|hello|hi|office|inquir(y|ies)|enquir(y|ies)|general|mail|team|admin|main|reception|frontdesk)$/,
    "general",
  ],
  [
    /^(support|service|customerservice|cs|help|care|orders?|dispatch|operations|ops|logistics|shipping|receiving|warehouse)$/,
    "operations",
  ],
  [/^(billing|accounts?|ap|ar|accounting|invoices?|payroll|finance)$/, "billing"],
  [/^(marketing|media|press|pr|news|social|webmaster|web)$/, "marketing"],
];

export function emailRole(local: string): string | null {
  const l = local.toLowerCase().replace(/[._-]/g, "");
  for (const [re, role] of ROLE_INBOXES) if (re.test(l)) return role;
  return null;
}

/** "jane.smith" / "jane_smith" / "jane-smith" → "Jane Smith"; anything else → null (not guessable). */
export function nameFromEmail(local: string): string | null {
  const parts = local.toLowerCase().split(/[._-]/);
  if (parts.length !== 2 || !parts.every((p) => /^[a-z]{2,20}$/.test(p))) return null;
  if (emailRole(parts[0]) || emailRole(parts[1])) return null;
  return parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");
}

function cleanEmail(raw: string): string | null {
  const e = raw
    .trim()
    .toLowerCase()
    .replace(/^mailto:/, "")
    .split("?")[0]
    .replace(/^[.%+-]+|[.]+$/g, "");
  const at = e.lastIndexOf("@");
  if (at < 1) return null;
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  const registrable = getDomain(domain);
  if (
    !registrable ||
    FILE_LIKE.test(e) ||
    NO_REPLY.test(local) ||
    JUNK_DOMAINS.has(domain) ||
    JUNK_DOMAINS.has(registrable)
  )
    return null;
  if (/^[0-9a-f]{16,}$/.test(local)) return null; // tracking hashes (e.g. Sentry DSNs)
  return `${local}@${domain}`;
}

function emailFinding(email: string, ctx: PageContext, method: Finding["method"], evidence: string): Finding {
  const [local, domain] = email.split("@") as [string, string];
  const sameSite = getDomain(domain) === ctx.siteDomain;
  const free = FREE_MAIL.has(domain);
  const base = method === "mailto" || method === "jsonld" ? 0.95 : 0.85;
  const confidence = sameSite ? base : free ? base - 0.2 : base - 0.3;
  const role = emailRole(local);
  return {
    kind: "email",
    value: email,
    data: { role, generic: role !== null, sameSite, personName: role ? null : nameFromEmail(local) },
    confidence: clamp01(confidence),
    evidence,
    method,
  };
}

export function extractEmails(doc: HtmlDocument, ctx: PageContext): Finding[] {
  const out: Finding[] = [];
  for (const l of doc.links) {
    if (!/^mailto:/i.test(l.href)) continue;
    const e = cleanEmail(decodeURIComponent(l.href));
    if (e) out.push(emailFinding(e, ctx, "mailto", l.text ? `${l.text} <${e}>` : e));
  }
  for (const m of doc.text.matchAll(EMAIL)) {
    const e = cleanEmail(m[0]);
    if (e) out.push(emailFinding(e, ctx, "text", around(doc.text, m.index, m.index + m[0].length)));
  }
  for (const m of doc.text.matchAll(OBFUSCATED)) {
    const domain = m[2].replace(/\s*(?:\[dot\]|\(dot\)|\{dot\}|\s+dot\s+)\s*/gi, ".").replace(/\s+/g, "");
    const e = cleanEmail(`${m[1]}@${domain}`);
    if (e && getDomain(domain) === ctx.siteDomain)
      out.push({
        ...emailFinding(e, ctx, "text", around(doc.text, m.index, m.index + m[0].length)),
        confidence: 0.7,
      });
  }
  return out;
}

// ── Phones ──────────────────────────────────────────────────────────────────

const FAX_BEFORE = /\bfax\b[^0-9\n]{0,12}$/i;
const PHONE_ROLE: [RegExp, string][] = [
  [/\b(hr|human resources|careers?|jobs|recruit\w*|employment|hiring)\b/i, "hiring"],
  [/\b(sales|quotes?)\b/i, "sales"],
  [/\b(toll[- ]free)\b/i, "general"],
];

function phoneRole(context: string): string | null {
  for (const [re, role] of PHONE_ROLE) if (re.test(context)) return role;
  return null;
}

export function extractPhones(doc: HtmlDocument, ctx: PageContext): Finding[] {
  const country = ctx.defaultCountry as CountryCode;
  const out: Finding[] = [];
  for (const l of doc.links) {
    if (!/^tel:/i.test(l.href)) continue;
    const p = parsePhoneNumberFromString(decodeURIComponent(l.href.slice(4)), country);
    if (p?.isValid())
      out.push({
        kind: "phone",
        value: p.number,
        data: { role: phoneRole(l.text), fax: false, display: p.formatNational() },
        confidence: 0.95,
        evidence: l.text || p.formatNational(),
        method: "tel",
      });
  }
  for (const m of findPhoneNumbersInText(doc.text, country)) {
    if (!m.number.isValid()) continue;
    const before = doc.text.slice(Math.max(0, m.startsAt - 30), m.startsAt);
    const evidence = around(doc.text, m.startsAt, m.endsAt, 50);
    const fax = FAX_BEFORE.test(before);
    out.push({
      kind: "phone",
      value: m.number.number,
      data: { role: fax ? "fax" : phoneRole(before), fax, display: m.number.formatNational() },
      confidence: fax ? 0.7 : 0.85,
      evidence,
      method: "text",
    });
  }
  return out;
}

// ── Social profiles ─────────────────────────────────────────────────────────

const SOCIAL: { network: string; host: RegExp; path: RegExp; skip?: RegExp }[] = [
  {
    network: "linkedin",
    host: /(^|\.)linkedin\.com$/,
    path: /^\/(company|school|showcase)\/[^/?#]+|^\/in\/[^/?#]+/,
    skip: /shareArticle|\/sharing\//,
  },
  {
    network: "facebook",
    host: /(^|\.)facebook\.com$|^fb\.com$/,
    path: /^\/(?!sharer|share|plugins|dialog|tr\b|login|events\/|groups\/|hashtag)[^/?#]{2,}/,
  },
  { network: "instagram", host: /(^|\.)instagram\.com$/, path: /^\/(?!p\/|explore|accounts)[^/?#]{2,}/ },
  {
    network: "x",
    host: /(^|\.)(twitter|x)\.com$/,
    path: /^\/(?!intent|share|home|hashtag|search)[^/?#]{2,}/,
  },
  { network: "youtube", host: /(^|\.)youtube\.com$/, path: /^\/(channel\/|c\/|user\/|@)[^/?#]+/ },
  { network: "tiktok", host: /(^|\.)tiktok\.com$/, path: /^\/@[^/?#]+/ },
];

/** Canonical profile URL (https, no www, no query or trailing slash) or null for share widgets and posts. */
export function canonicalSocial(href: string): { network: string; url: string } | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|[a-z]{2})\./, "");
  for (const s of SOCIAL) {
    if (!s.host.test(host) || s.skip?.test(href)) continue;
    const m = s.path.exec(u.pathname);
    if (!m) return null;
    const path = m[0].replace(/\/+$/, "");
    const canonicalHost = s.network === "x" ? "x.com" : host;
    return { network: s.network, url: `https://${canonicalHost}${path}` };
  }
  return null;
}

export function extractSocials(doc: HtmlDocument): Finding[] {
  const out: Finding[] = [];
  for (const l of doc.links) {
    const s = canonicalSocial(l.href);
    if (!s) continue;
    const personal = s.network === "linkedin" && s.url.includes("/in/");
    out.push({
      kind: personal ? "person" : "social",
      value: s.url,
      data: personal
        ? { name: l.text || s.url.split("/in/")[1], title: null, email: null, phone: null }
        : { network: s.network },
      confidence: personal ? 0.5 : 0.9,
      evidence: l.text ? `${l.text} → ${s.url}` : s.url,
      method: "anchor",
    });
  }
  return out;
}
