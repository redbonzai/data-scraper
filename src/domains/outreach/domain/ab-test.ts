import { createHash } from "node:crypto";
import type { Variant } from "./campaign.js";

/** A stable 50/50 split: the same contact in the same campaign always gets the same variant. */
export function variantFor(campaignId: string, email: string): Variant {
  const h = createHash("sha256").update(`${campaignId}:${email.toLowerCase()}`).digest();
  return (h[0] & 1) === 0 ? "A" : "B";
}

export interface VariantStats {
  drafts: number;
  approved: number;
  sent: number;
  replied: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
}

export interface AbResult {
  A: VariantStats & { replyRate: number | null };
  B: VariantStats & { replyRate: number | null };
  /** B's reply rate minus A's, in percentage points. */
  replyRateDifference: number | null;
  /** More sends per variant before the difference is meaningful (95% confidence, 80% power); null when unknown. */
  moreSendsNeeded: number | null;
}

const rate = (s: VariantStats) => (s.sent ? s.replied / s.sent : null);

/** Sample size per group to detect p1 vs p2 with a two-sided test at 95% confidence and 80% power. */
export function sampleSizePerGroup(p1: number, p2: number): number | null {
  if (p1 === p2) return null;
  const za = 1.96;
  const zb = 0.8416;
  const pbar = (p1 + p2) / 2;
  const n =
    (za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 /
    (p1 - p2) ** 2;
  return Math.ceil(n);
}

export function abResult(a: VariantStats, b: VariantStats): AbResult {
  const ra = rate(a);
  const rb = rate(b);
  const diff = ra === null || rb === null ? null : Math.round((rb - ra) * 1000) / 10;
  const n = ra === null || rb === null ? null : sampleSizePerGroup(ra, rb);
  return {
    A: { ...a, replyRate: ra },
    B: { ...b, replyRate: rb },
    replyRateDifference: diff,
    moreSendsNeeded: n === null ? null : Math.max(0, n - Math.min(a.sent, b.sent)),
  };
}
