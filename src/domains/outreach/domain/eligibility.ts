/** Everything known about one would-be recipient when a draft is created or sent. */
export interface EligibilityFacts {
  email: string | null;
  /** Whether the address is a person's (named contact) or a shared inbox. */
  personal: boolean;
  suppressedEmail: boolean;
  suppressedDomain: boolean;
  /** The company's region policy (Decision 0006). */
  personalData: "full" | "generic_inboxes_only";
  alreadyInCampaign: boolean;
  /** Sent anything to this address within the recontact window, in any campaign. */
  contactedRecently: boolean;
  everReplied: boolean;
  freshJobs: number;
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

/** The outreach rules, in one place (plan Phase 5, Compliance rules). The first rule broken is reported. */
export function checkEligibility(f: EligibilityFacts): Eligibility {
  if (!f.email) return { ok: false, reason: "No email address" };
  if (f.suppressedEmail || f.suppressedDomain) return { ok: false, reason: "On the do-not-contact list" };
  if (f.personal && f.personalData !== "full")
    return { ok: false, reason: "Region keeps generic inboxes only" };
  if (f.everReplied) return { ok: false, reason: "Already replied" };
  if (f.alreadyInCampaign) return { ok: false, reason: "Already in this campaign" };
  if (f.contactedRecently) return { ok: false, reason: "Emailed recently" };
  if (f.freshJobs < 1) return { ok: false, reason: "No fresh job" };
  return { ok: true };
}
