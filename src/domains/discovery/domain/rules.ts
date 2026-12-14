import type { ProjectConfig } from "@domains/projects";
import type { SearchProfile } from "./search-profile.js";
import type { TriageRules } from "./triage.js";

export function triageRules(
  profile: Pick<SearchProfile, "excludeDomains">,
  project: Pick<ProjectConfig, "relevance" | "enterprise_watchlist">,
  listingDomains: readonly string[],
): TriageRules {
  return {
    positive: project.relevance.keywords_positive,
    negative: project.relevance.keywords_negative,
    minScore: project.relevance.min_score,
    excludeDomains: new Set(profile.excludeDomains),
    listingDomains: new Set(listingDomains),
    watchlist: new Set(project.enterprise_watchlist),
  };
}

const COUNTRY_BY_NAME: Record<string, string> = {
  "united states": "US",
  canada: "CA",
  mexico: "MX",
  "united kingdom": "GB",
  ireland: "IE",
  germany: "DE",
  france: "FR",
  spain: "ES",
  netherlands: "NL",
  brazil: "BR",
  colombia: "CO",
  chile: "CL",
  argentina: "AR",
  peru: "PE",
  guatemala: "GT",
  "costa rica": "CR",
  panama: "PA",
};

/** Country code for a search location ("Houston, Texas, United States" → US); US when unknown. */
export function countryOf(location: string | null): string {
  if (!location) return "US";
  const last = location.split(",").pop()?.trim().toLowerCase() ?? "";
  return COUNTRY_BY_NAME[last] ?? "US";
}
