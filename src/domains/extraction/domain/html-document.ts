import { parse, type HTMLElement } from "node-html-parser";

export interface DocLink {
  href: string;
  text: string;
}

/** A parsed page: visible text (scripts and styles removed), links, JSON-LD blocks, meta tags and title. */
export interface HtmlDocument {
  root: HTMLElement;
  text: string;
  links: DocLink[];
  jsonLd: unknown[];
  meta: Map<string, string>;
  title: string | null;
}

const BLOCK_TAGS = /<\/(p|div|li|tr|h[1-6]|section|article|header|footer|address|br|td|dd|dt)>|<br\s*\/?>/gi;

export function parseDocument(html: string, baseUrl: string): HtmlDocument {
  // Line breaks after block elements keep "Phone: 713…" and the next line from running together.
  const root = parse(
    html.replace(BLOCK_TAGS, (m) => `${m}\n`),
    {
      comment: false,
      blockTextElements: { script: true, style: false, noscript: false, pre: true },
    },
  );
  const jsonLd: unknown[] = [];
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = s.rawText.trim();
    if (!raw) continue;
    try {
      jsonLd.push(JSON.parse(raw));
    } catch {
      try {
        jsonLd.push(JSON.parse(raw.replace(/,\s*([}\]])/g, "$1"))); // tolerate trailing commas
      } catch {
        /* invalid JSON-LD is ignored */
      }
    }
  }
  const meta = new Map<string, string>();
  for (const m of root.querySelectorAll("meta")) {
    const key = (m.getAttribute("property") ?? m.getAttribute("name") ?? "").toLowerCase();
    const content = m.getAttribute("content");
    if (key && content && !meta.has(key)) meta.set(key, content.trim());
  }
  const title = root.querySelector("title")?.text.replace(/\s+/g, " ").trim() || null;
  for (const el of root.querySelectorAll("script, style, noscript, template, svg")) el.remove();
  const links: DocLink[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!.trim();
    let abs = href;
    if (!/^(mailto|tel):/i.test(href)) {
      try {
        abs = new URL(href, baseUrl).toString();
      } catch {
        continue;
      }
    }
    links.push({ href: abs, text: a.text.replace(/\s+/g, " ").trim() });
  }
  const body = root.querySelector("body") ?? root;
  const text = body.text
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return { root, text, links, jsonLd, meta, title };
}

/** ±radius characters around [start, end), on one line, trimmed to 200 chars. */
export function around(text: string, start: number, end: number, radius = 60): string {
  const from = Math.max(0, start - radius);
  const to = Math.min(text.length, end + radius);
  return text.slice(from, to).replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Flattens JSON-LD (arrays, @graph, nested objects) into every object node. */
export function jsonLdNodes(blocks: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 6 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => visit(x, depth + 1));
    const o = v as Record<string, unknown>;
    out.push(o);
    for (const child of Object.values(o)) if (child && typeof child === "object") visit(child, depth + 1);
  };
  blocks.forEach((b) => visit(b, 0));
  return out;
}

export function typesOf(node: Record<string, unknown>): string[] {
  const t = node["@type"];
  return (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === "string");
}

export const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
