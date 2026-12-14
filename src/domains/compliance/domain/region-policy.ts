/**
 * Region policy (Decision 0006). Company data is always kept; what may be kept about people depends on where the
 * company is and on the project's region settings. Anything unknown is treated conservatively.
 */
export type PersonalDataPolicy = "full" | "generic_inboxes_only";

export interface RegionSetting {
  code: string;
  enabled: boolean;
  personalData: PersonalDataPolicy;
}

const EU = new Set([
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
]);
const LATAM = new Set([
  "AR",
  "BO",
  "BR",
  "CL",
  "CO",
  "CR",
  "CU",
  "DO",
  "EC",
  "SV",
  "GT",
  "HN",
  "NI",
  "PA",
  "PY",
  "PE",
  "PR",
  "UY",
  "VE",
]);
const UK = new Set(["GB", "UK", "GG", "JE", "IM"]);

/** ISO country → compliance region code, or null when no region covers it. */
export function regionOf(country: string | null): string | null {
  if (!country) return null;
  const c = country.toUpperCase();
  if (c === "US" || c === "CA" || c === "MX") return c;
  if (UK.has(c)) return "UK";
  if (EU.has(c)) return "EU";
  if (LATAM.has(c)) return "LATAM";
  return null;
}

const GENERIC_TLDS = new Set(["com", "net", "org", "us", "biz", "info", "co", "io", "llc", "inc"]);

export interface PolicyInput {
  country: string | null;
  domain: string | null;
  /** True when the site lists a North American (+1) number. */
  hasNanpPhone: boolean;
}

export interface PolicyDecision {
  region: string | null;
  personalData: PersonalDataPolicy;
  reason: string;
}

/**
 * Decides the personal-data policy for one company under several projects' settings: the strictest wins.
 * Unknown country: full only when the site has a +1 number and a generic TLD (a US-style business); otherwise
 * generic inboxes only.
 */
export function decidePolicy(input: PolicyInput, projects: RegionSetting[][]): PolicyDecision {
  let region = regionOf(input.country);
  let assumed = false;
  if (!region && !input.country) {
    const tld = input.domain?.split(".").pop()?.toLowerCase() ?? "";
    if (input.hasNanpPhone && GENERIC_TLDS.has(tld)) {
      region = "US";
      assumed = true;
    }
  }
  if (!region)
    return {
      region: null,
      personalData: "generic_inboxes_only",
      reason: input.country ? `No region covers ${input.country}` : "Country unknown",
    };
  if (projects.length === 0)
    return { region, personalData: "generic_inboxes_only", reason: "No project settings" };
  for (const settings of projects) {
    const s = settings.find((r) => r.code === region);
    if (!s) return { region, personalData: "generic_inboxes_only", reason: `${region} is not configured` };
    if (!s.enabled) return { region, personalData: "generic_inboxes_only", reason: `${region} is disabled` };
    if (s.personalData !== "full")
      return { region, personalData: "generic_inboxes_only", reason: `${region}: generic inboxes only` };
  }
  return {
    region,
    personalData: "full",
    reason: assumed ? "US assumed from a +1 number and a generic domain" : `${region}: full`,
  };
}
