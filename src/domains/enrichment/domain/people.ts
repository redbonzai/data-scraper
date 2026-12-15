import { getDomain } from "tldts";

/** A person found by a free people search: no email or phone yet. */
export interface PersonCandidate {
  id: string;
  firstName: string;
  /** The provider shows only part of the surname until the person is revealed (e.g. "Po***r"). */
  lastNameMasked: string | null;
  title: string | null;
  hasEmail: boolean;
}

/** A person after a (paid) reveal. */
export interface RevealedPerson {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  emailStatus: string | null;
  linkedinUrl: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  organizationDomain: string | null;
}

export interface PeopleQuery {
  domain: string;
  titles: string[];
  /** Apollo-style places, e.g. "Austin, Texas, US" or "Texas, US"; empty = anywhere. */
  locations: string[];
}

const US_STATES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  PR: "Puerto Rico",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
};

/**
 * Where to look, nearest first: the job's city, then its state, then anywhere. Outside the US only "anywhere in
 * that country" and "anywhere" are tried.
 */
export function locationTiers(city: string | null, state: string | null, country: string | null): string[][] {
  const c = (country ?? "US").toUpperCase();
  if (c !== "US") return [[c], []];
  const stateName = state ? (US_STATES[state.toUpperCase()] ?? state) : null;
  const tiers: string[][] = [];
  if (city && stateName) tiers.push([`${city}, ${stateName}, US`]);
  if (stateName) tiers.push([`${stateName}, US`]);
  tiers.push([]);
  return tiers;
}

/** Best match first: the earliest wanted title a candidate's title contains; candidates without an email last. */
export function rankCandidates(candidates: PersonCandidate[], titles: string[]): PersonCandidate[] {
  const wanted = titles.map((t) => t.toLowerCase());
  const rank = (c: PersonCandidate) => {
    const t = (c.title ?? "").toLowerCase();
    const i = wanted.findIndex((w) => t.includes(w));
    return (c.hasEmail ? 0 : 1000) + (i === -1 ? 500 : i);
  };
  return [...candidates]
    .filter((c) => c.hasEmail)
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

/**
 * Only a verified work email at the company's own domain is usable: never a personal address, never one the
 * provider could not verify.
 */
export function usableEmail(p: RevealedPerson, companyDomain: string): string | null {
  if (!p.email || p.emailStatus !== "verified") return null;
  const at = p.email.lastIndexOf("@");
  const domain = getDomain(p.email.slice(at + 1).toLowerCase());
  return at > 0 && domain === getDomain(companyDomain) ? p.email.toLowerCase() : null;
}

/** Stable cache key for a people search. */
export function searchKey(q: PeopleQuery): string {
  return JSON.stringify({
    d: q.domain.toLowerCase(),
    t: [...q.titles].map((t) => t.toLowerCase()).sort(),
    l: q.locations,
  });
}
