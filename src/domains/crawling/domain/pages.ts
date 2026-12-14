import { parse, type HTMLElement } from "node-html-parser";
import { getDomain } from "tldts";

export type PageType = "home" | "contact" | "about" | "careers" | "team" | "locations" | "other";

/** Paths probed in robots.txt to tell "allowed" from "partially disallowed". */
export const KEY_PATHS = ["/contact", "/about", "/careers", "/jobs", "/team", "/locations"] as const;

/** Page types worth fetching, best first. Contact pages carry phones and emails; careers prove hiring. */
const PRIORITY: Exclude<PageType, "home" | "other">[] = ["contact", "about", "careers", "team", "locations"];

const PATTERNS: Record<Exclude<PageType, "home" | "other">, RegExp> = {
  contact: /\b(contact|contact[-_ ]?us|get[-_ ]?in[-_ ]?touch|reach[-_ ]?us|request[-_ ]?a[-_ ]?quote)\b/i,
  about: /\b(about|about[-_ ]?us|who[-_ ]?we[-_ ]?are|our[-_ ]?(company|story)|company)\b/i,
  careers:
    /\b(careers?|jobs?|employment|join[-_ ]?(us|our[-_ ]?team)|work[-_ ]?with[-_ ]?us|hiring|apply)\b/i,
  team: /\b(team|our[-_ ]?team|leadership|management|staff|people)\b/i,
  locations: /\b(locations?|branches|offices|facilities|warehouses|find[-_ ]?us|service[-_ ]?areas?)\b/i,
};

const SKIP_EXTENSIONS =
  /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|docx?|xlsx?|pptx?|mp4|mp3|mov|css|js|xml|json|txt)$/i;
const SKIP_PATHS =
  /\/(wp-admin|wp-login|login|signin|sign-in|cart|checkout|account|search|feed|tag|category|author|privacy|terms|cookie)/i;

export interface Link {
  url: string;
  text: string;
}

/** Classifies a link by its path and anchor text; path wins when they disagree. */
export function classifyLink(url: string, text: string): PageType {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return "other";
  }
  if (path === "/" || path === "") return "home";
  const segments = path.replace(/[/]+$/, "").split("/").filter(Boolean);
  const last = segments.at(-1) ?? "";
  for (const t of PRIORITY) if (PATTERNS[t].test(last.replace(/\.(html?|php|aspx?)$/i, ""))) return t;
  for (const t of PRIORITY) if (PATTERNS[t].test(text)) return t;
  return "other";
}

/** Canonical form for comparing and storing URLs: no fragment, no trailing slash (except root), lowercase host. */
export function canonicalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    for (const p of [...u.searchParams.keys()])
      if (/^(utm_|gclid|fbclid|ref$|source$)/i.test(p)) u.searchParams.delete(p);
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.toString();
  } catch {
    return null;
  }
}

export interface ParsedPage {
  title: string | null;
  links: Link[];
  textLength: number;
  scripts: number;
}

export function parseHtml(html: string, baseUrl: string): ParsedPage {
  const root = parse(html, {
    comment: false,
    blockTextElements: { script: false, style: false, noscript: false },
  });
  const title = root.querySelector("title")?.text.trim().replace(/\s+/g, " ") || null;
  const links: Link[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    let abs: string;
    try {
      abs = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    links.push({
      url: abs,
      text: (a.text || a.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 120),
    });
  }
  const body = root.querySelector("body") ?? root;
  return { title, links, textLength: visibleText(body).length, scripts: countScripts(html) };
}

function visibleText(el: HTMLElement): string {
  return el.text.replace(/\s+/g, " ").trim();
}

function countScripts(html: string): number {
  return (html.match(/<script\b/gi) ?? []).length;
}

/**
 * True when a page's content is probably drawn by JavaScript: very little visible text but script tags, an
 * empty app root, or a "please enable JavaScript" notice.
 */
export function needsRendering(html: string, parsed: ParsedPage): boolean {
  if (
    /enable javascript|requires javascript|javascript (is )?(disabled|required)/i.test(html) &&
    parsed.textLength < 1500
  )
    return true;
  const emptyRoot = /<div[^>]+id=["'](root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i.test(html);
  return parsed.textLength < 200 && (parsed.scripts >= 2 || emptyRoot);
}

/**
 * Picks the pages to fetch after the home page: same site only, no files or account pages, at most one per
 * type in priority order (contact, about, careers, team, locations), up to `max` pages.
 */
export function selectPages(homeUrl: string, links: Link[], max: number): { url: string; type: PageType }[] {
  const siteDomain = getDomain(new URL(homeUrl).hostname);
  const home = canonicalUrl(homeUrl);
  const best = new Map<PageType, string>();
  for (const link of links) {
    const url = canonicalUrl(link.url);
    if (!url || url === home) continue;
    const u = new URL(url);
    if (getDomain(u.hostname) !== siteDomain) continue;
    if (SKIP_EXTENSIONS.test(u.pathname) || SKIP_PATHS.test(u.pathname)) continue;
    const type = classifyLink(url, link.text);
    if (type === "home" || type === "other" || best.has(type)) continue;
    best.set(type, url);
  }
  return PRIORITY.filter((t) => best.has(t))
    .map((t) => ({ url: best.get(t)!, type: t }))
    .slice(0, Math.max(0, max));
}
