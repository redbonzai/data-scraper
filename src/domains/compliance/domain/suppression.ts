import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { getDomain } from "tldts";

export type SuppressionKind = "email" | "phone" | "domain";

export interface Suppression {
  id: string;
  kind: SuppressionKind;
  value: string;
  reason: string;
  createdBy: string | null;
  createdAt: Date;
}

/** Normalises a suppression value, or returns null when it is not a valid email, phone or domain. */
export function normaliseSuppression(kind: SuppressionKind, raw: string): string | null {
  const v = raw.trim().toLowerCase();
  switch (kind) {
    case "email":
      return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(v) ? v.replace(/^mailto:/, "") : null;
    case "phone": {
      const p = parsePhoneNumberFromString(raw.trim(), "US");
      return p?.isValid() ? p.number : null;
    }
    case "domain":
      return getDomain(v.replace(/^https?:\/\//, "").split("/")[0]) ?? null;
  }
}

/** Matches contact points against the list: exact email or phone, or any email at a suppressed domain. */
export class SuppressionMatcher {
  private readonly emails = new Set<string>();
  private readonly phones = new Set<string>();
  private readonly domains = new Set<string>();

  constructor(list: Pick<Suppression, "kind" | "value">[]) {
    for (const s of list)
      (s.kind === "email" ? this.emails : s.kind === "phone" ? this.phones : this.domains).add(s.value);
  }

  domainSuppressed(domain: string | null): boolean {
    return !!domain && this.domains.has(getDomain(domain) ?? domain);
  }

  matches(type: string, value: string): boolean {
    if (type === "email") return this.emails.has(value) || this.domainSuppressed(value.split("@")[1] ?? null);
    if (type === "phone") return this.phones.has(value);
    return false;
  }
}
