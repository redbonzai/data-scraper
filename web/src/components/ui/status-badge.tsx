import { Badge } from "./badge";

type Tone = "neutral" | "good" | "warn" | "bad" | "brand";

const TONES: Record<string, Tone> = {
  queued: "neutral",
  running: "brand",
  completed: "good",
  stopped_budget: "warn",
  failed: "bad",
  pending: "neutral",
  crawling: "brand",
  done: "good",
  blocked: "warn",
  error: "bad",
  accepted: "good",
  below_threshold: "neutral",
  excluded: "neutral",
  listing: "neutral",
  duplicate: "neutral",
  allowed: "good",
  partially_disallowed: "warn",
  disallowed: "bad",
  unknown: "neutral",
  supported: "good",
  unsupported: "bad",
  fresh: "good",
  undated: "warn",
  stale: "neutral",
};

const LABELS: Record<string, string> = {
  stopped_budget: "budget reached",
  below_threshold: "below threshold",
  partially_disallowed: "partly disallowed",
  undated: "no posted date",
};

/** One badge style for run, site, hit and robots states so the screens read the same way. */
export function StatusBadge({ value }: { value: string }) {
  return <Badge tone={TONES[value] ?? "neutral"}>{LABELS[value] ?? value}</Badge>;
}
