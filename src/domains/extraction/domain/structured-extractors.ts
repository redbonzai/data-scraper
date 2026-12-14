import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { canonicalSocial } from "./contact-extractors.js";
import { type AddressValue, type Finding, type PageContext } from "./finding.js";
import { around, jsonLdNodes, str, typesOf, type HtmlDocument } from "./html-document.js";

const ORG_TYPES =
  /Organization|Business|Corporation|Store|Company|Contractor|Agency|Service|MovingCompany|AutoDealer|Restaurant|Warehouse|Brand/;
const COUNTRY_NAMES: Record<string, string> = {
  "united states": "US",
  usa: "US",
  "united states of america": "US",
  us: "US",
  america: "US",
  canada: "CA",
  mexico: "MX",
  méxico: "MX",
  "united kingdom": "GB",
  uk: "GB",
  "great britain": "GB",
  england: "GB",
};

export function countryCode(raw: unknown): string | null {
  const v = typeof raw === "object" && raw !== null ? str((raw as Record<string, unknown>).name) : str(raw);
  if (!v) return null;
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase() === "UK" ? "GB" : v.toUpperCase();
  return COUNTRY_NAMES[v.toLowerCase()] ?? null;
}

function addressFrom(node: unknown, ctx: PageContext): AddressValue | null {
  if (!node || typeof node !== "object") return null;
  const a = node as Record<string, unknown>;
  const line1 = str(a.streetAddress);
  const city = str(a.addressLocality);
  if (!line1 && !city) return null;
  return {
    line1,
    line2: null,
    city,
    region: str(a.addressRegion),
    postalCode: str(a.postalCode),
    country: countryCode(a.addressCountry) ?? ctx.defaultCountry,
  };
}

export const addressKey = (a: AddressValue) =>
  [a.line1, a.city, a.region, a.postalCode, a.country]
    .map((x) => (x ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""))
    .join("|");

export const formatAddress = (a: AddressValue) =>
  [
    a.line1,
    a.line2,
    [a.city, [a.region, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    a.country,
  ]
    .filter(Boolean)
    .join(", ");

function phoneFinding(raw: unknown, ctx: PageContext, evidence: string): Finding | null {
  const v = str(raw);
  if (!v) return null;
  const p = parsePhoneNumberFromString(v, ctx.defaultCountry as CountryCode);
  return p?.isValid()
    ? {
        kind: "phone",
        value: p.number,
        data: { role: null, fax: false, display: p.formatNational() },
        confidence: 0.95,
        evidence,
        method: "jsonld",
      }
    : null;
}

/** Organization, LocalBusiness, Person, JobPosting and PostalAddress from JSON-LD. */
export function extractJsonLd(doc: HtmlDocument, ctx: PageContext): Finding[] {
  const out: Finding[] = [];
  for (const node of jsonLdNodes(doc.jsonLd)) {
    const types = typesOf(node);
    const name = str(node.name);
    const evidence = `${types.join("/")}: ${name ?? ""}`.slice(0, 200);
    if (types.some((t) => ORG_TYPES.test(t)) && !types.includes("WebSite") && !types.includes("WebPage")) {
      if (name) out.push({ kind: "company_name", value: name, confidence: 0.95, evidence, method: "jsonld" });
      const desc = str(node.description);
      if (desc)
        out.push({
          kind: "description",
          value: desc.slice(0, 1000),
          confidence: 0.9,
          evidence: desc.slice(0, 200),
          method: "jsonld",
        });
      for (const t of [node.telephone].flat()) {
        const f = phoneFinding(t, ctx, `${evidence} · telephone ${String(t)}`);
        if (f) out.push(f);
      }
      const email = str(node.email)
        ?.replace(/^mailto:/i, "")
        .toLowerCase();
      if (email && email.includes("@"))
        out.push({
          kind: "email",
          value: email,
          data: { role: null, generic: false, sameSite: true, personName: null },
          confidence: 0.9,
          evidence: `${evidence} · email`,
          method: "jsonld",
        });
      for (const s of [node.sameAs].flat()) {
        const social = typeof s === "string" ? canonicalSocial(s) : null;
        if (social)
          out.push({
            kind: "social",
            value: social.url,
            data: { network: social.network },
            confidence: 0.95,
            evidence: `${evidence} · sameAs`,
            method: "jsonld",
          });
      }
    }
    if (types.includes("PostalAddress")) {
      const a = addressFrom(node, ctx);
      if (a)
        out.push({
          kind: "address",
          value: addressKey(a),
          data: a,
          confidence: 0.95,
          evidence: Object.values(a).filter(Boolean).join(", ").slice(0, 200),
          method: "jsonld",
        });
    }
    if (types.includes("Person") && name) {
      out.push({
        kind: "person",
        value: name,
        data: {
          name,
          title: str(node.jobTitle),
          email:
            str(node.email)
              ?.replace(/^mailto:/i, "")
              .toLowerCase() ?? null,
          phone: phoneFinding(node.telephone, ctx, "")?.value ?? null,
        },
        confidence: 0.85,
        evidence: `${name}${str(node.jobTitle) ? `, ${str(node.jobTitle)}` : ""}`,
        method: "jsonld",
      });
    }
    if (types.includes("JobPosting")) {
      const title = str(node.title);
      if (title)
        out.push({
          kind: "job_title",
          value: title.slice(0, 120),
          confidence: 0.95,
          evidence: `JobPosting: ${title}`.slice(0, 200),
          method: "jsonld",
        });
    }
  }
  return out;
}

/** schema.org microdata addresses: itemprop="address" / itemtype PostalAddress. */
export function extractMicrodataAddresses(doc: HtmlDocument, ctx: PageContext): Finding[] {
  const out: Finding[] = [];
  for (const el of doc.root.querySelectorAll('[itemtype*="PostalAddress"]')) {
    const get = (p: string) =>
      el.querySelector(`[itemprop="${p}"]`)?.text.replace(/\s+/g, " ").trim() || null;
    const a: AddressValue = {
      line1: get("streetAddress"),
      line2: null,
      city: get("addressLocality"),
      region: get("addressRegion"),
      postalCode: get("postalCode"),
      country: countryCode(get("addressCountry")) ?? ctx.defaultCountry,
    };
    if (a.line1 || a.city)
      out.push({
        kind: "address",
        value: addressKey(a),
        data: a,
        confidence: 0.9,
        evidence: el.text.replace(/\s+/g, " ").trim().slice(0, 200),
        method: "microdata",
      });
  }
  return out;
}

// ── US street addresses in text ─────────────────────────────────────────────

const STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR";
const SUFFIX =
  "St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pkwy|Parkway|Hwy|Highway|Ct|Court|Cir|Circle|Pl|Place|Ter|Terrace|Trl|Trail|Loop|Fwy|Freeway|Pike|Plaza|Sq|Square|Expy|Expressway|Row|Run|Pass|Crossing|Xing|Center|Ctr";
const US_ADDRESS = new RegExp(
  `\\b(\\d{1,6}[A-Z]?\\s+(?:[NSEW]\\.?\\s+)?[A-Za-z0-9.'\\- ]{2,40}?\\s(?:${SUFFIX})\\.?(?:\\s+[NSEW]{1,2}\\.?)?)` +
    `(?:,?\\s*((?:Suite|Ste\\.?|Unit|Bldg\\.?|Building|#)\\s*[\\w-]+))?` +
    `,?\\s*\\n?\\s*([A-Za-z][A-Za-z .'-]{1,30}?),\\s*(${STATES})\\.?\\s+(\\d{5})(?:-\\d{4})?\\b`,
  "g",
);

export function extractTextAddresses(doc: HtmlDocument): Finding[] {
  const out: Finding[] = [];
  for (const m of doc.text.matchAll(US_ADDRESS)) {
    const a: AddressValue = {
      line1: m[1].replace(/\s+/g, " ").trim(),
      line2: m[2]?.trim() ?? null,
      city: m[3].trim(),
      region: m[4],
      postalCode: m[5],
      country: "US",
    };
    out.push({
      kind: "address",
      value: addressKey(a),
      data: a,
      confidence: 0.8,
      evidence: around(doc.text, m.index, m.index + m[0].length, 20),
      method: "text",
    });
  }
  return out;
}
