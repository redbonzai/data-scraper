import { getDomain } from "tldts";

export type HitDecision = "accepted" | "below_threshold" | "excluded" | "listing" | "duplicate";

export interface TriageRules {
  positive: string[];
  negative: string[];
  minScore: number;
  /** Registrable domains excluded by the profile. */
  excludeDomains: ReadonlySet<string>;
  /** Job boards, directories and social sites (providers.yaml discovery.listing_domains). */
  listingDomains: ReadonlySet<string>;
  /** Enterprise targets the project always wants (accepted regardless of score). */
  watchlist: ReadonlySet<string>;
}

export interface RawHit {
  url: string;
  title: string | null;
  snippet: string | null;
}

export interface TriageResult {
  domain: string;
  score: number;
  decision: HitDecision;
  reasons: string[];
}

/** Where a keyword appears and how much that counts toward relevance. */
const WEIGHTS = { title: 1, snippet: 0.6, url: 0.5 } as const;
/** One keyword counts at most this much, however often it appears. */
const PER_KEYWORD_CAP = 1.5;
/** Two different keywords in the title reach 1.0; one keyword in title and snippet reaches 0.75. */
const FULL_SCORE_AT = 2;
const NEGATIVE_PENALTY = 0.4;

export const normalizeText = (s: string | null) => (s ?? "").toLowerCase().replace(/[-_/.]+/g, " ");

export function contains(haystack: string, keyword: string): boolean {
  const k = keyword.toLowerCase().trim();
  if (!k) return false;
  return new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(haystack);
}

/**
 * Relevance in 0..1 from where the project's keywords appear. Each positive keyword adds its placements
 * (title 1.0, snippet 0.6, URL 0.5; at most 1.5 per keyword), the sum is divided by 2 and capped at 1; each
 * negative keyword found anywhere subtracts 0.4. With min_score 0.6, a single title mention is not enough.
 */
export function scoreHit(
  hit: RawHit,
  rules: Pick<TriageRules, "positive" | "negative">,
): {
  score: number;
  matched: string[];
  negatives: string[];
} {
  const title = normalizeText(hit.title);
  const snippet = normalizeText(hit.snippet);
  const url = normalizeText(hit.url);
  let raw = 0;
  const matched: string[] = [];
  for (const k of rules.positive) {
    const w = Math.min(
      PER_KEYWORD_CAP,
      (contains(title, k) ? WEIGHTS.title : 0) +
        (contains(snippet, k) ? WEIGHTS.snippet : 0) +
        (contains(url, k) ? WEIGHTS.url : 0),
    );
    if (w > 0) {
      raw += w;
      matched.push(k);
    }
  }
  const all = `${title} ${snippet} ${url}`;
  const negatives = rules.negative.filter((k) => contains(all, k));
  const score = Math.max(0, Math.min(1, raw / FULL_SCORE_AT) - NEGATIVE_PENALTY * negatives.length);
  return { score: Math.round(score * 1000) / 1000, matched, negatives };
}

/** Registrable domain of a URL, or null for anything that isn't a public http(s) site. */
export function hitDomain(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return getDomain(u.hostname) ?? null;
  } catch {
    return null;
  }
}

/**
 * Decides what happens to a search result. Order matters: unusable → excluded → listing → duplicate →
 * watchlist (always accepted) → score threshold. `acceptedDomains` holds domains already accepted in this run
 * and is updated when a hit is accepted.
 */
export function triageHit(hit: RawHit, rules: TriageRules, acceptedDomains: Set<string>): TriageResult {
  const domain = hitDomain(hit.url);
  const { score, matched, negatives } = scoreHit(hit, rules);
  const reasons = [...matched.map((m) => `+${m}`), ...negatives.map((n) => `-${n}`)];
  if (!domain)
    return { domain: "", score, decision: "excluded", reasons: [...reasons, "not a public web URL"] };
  if (rules.excludeDomains.has(domain))
    return { domain, score, decision: "excluded", reasons: [...reasons, "excluded by profile"] };
  if (rules.listingDomains.has(domain))
    return { domain, score, decision: "listing", reasons: [...reasons, "job board or directory"] };
  if (acceptedDomains.has(domain))
    return {
      domain,
      score,
      decision: "duplicate",
      reasons: [...reasons, "domain already accepted in this run"],
    };
  if (rules.watchlist.has(domain)) {
    acceptedDomains.add(domain);
    return { domain, score, decision: "accepted", reasons: [...reasons, "enterprise watchlist"] };
  }
  if (score < rules.minScore)
    return {
      domain,
      score,
      decision: "below_threshold",
      reasons: [...reasons, `score below ${rules.minScore}`],
    };
  acceptedDomains.add(domain);
  return { domain, score, decision: "accepted", reasons };
}
