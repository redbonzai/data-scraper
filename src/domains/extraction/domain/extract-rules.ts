import { extractEmails, extractPhones, extractSocials } from "./contact-extractors.js";
import { dedupeFindings, type Finding, type PageContext } from "./finding.js";
import { parseDocument } from "./html-document.js";
import {
  extractCompanyName,
  extractDescription,
  extractJobTitles,
  extractSegmentHints,
} from "./profile-extractors.js";
import { extractJsonLd, extractMicrodataAddresses, extractTextAddresses } from "./structured-extractors.js";

/** Country used to read local phone numbers, from the site's TLD (US unless the ccTLD says otherwise). */
export function defaultCountryFor(domain: string): string {
  const tld = domain.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    uk: "GB",
    ca: "CA",
    mx: "MX",
    de: "DE",
    fr: "FR",
    es: "ES",
    it: "IT",
    nl: "NL",
    ie: "IE",
    br: "BR",
    co: "CO",
    cl: "CL",
    ar: "AR",
    pe: "PE",
    gt: "GT",
    cr: "CR",
    pa: "PA",
  };
  return map[tld] ?? "US";
}

/**
 * Deterministic extraction from one page: structured data first (JSON-LD, microdata), then links (mailto, tel,
 * social), then text patterns. Every finding keeps its evidence. Same input → same output.
 */
export function extractRules(html: string, ctx: PageContext): Finding[] {
  const doc = parseDocument(html, ctx.url);
  return dedupeFindings([
    ...extractJsonLd(doc, ctx),
    ...extractMicrodataAddresses(doc, ctx),
    ...extractEmails(doc, ctx),
    ...extractPhones(doc, ctx),
    ...extractSocials(doc),
    ...extractTextAddresses(doc),
    ...extractCompanyName(doc, ctx),
    ...extractDescription(doc),
    ...extractJobTitles(doc, ctx),
    ...extractSegmentHints(doc),
  ]);
}
