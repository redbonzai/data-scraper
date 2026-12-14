import { ValidationError } from "@core/error";
import { toNormalizedEmail } from "@core/types";

export type AccessRuleKind = "domain" | "email";
export type AccessRuleSource = "config" | "env" | "ui";

export interface AccessRule {
  id: string;
  kind: AccessRuleKind;
  value: string;
  superAdmin: boolean;
  active: boolean;
  note: string | null;
  source: AccessRuleSource;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewAccessRule {
  kind: AccessRuleKind;
  value: string;
  superAdmin: boolean;
  note: string | null;
  source: AccessRuleSource;
  createdBy: string | null;
}

const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Normalizes and validates a rule value: lower-cased domain or email. Super admin applies to emails only. */
export function normalizeRule(
  kind: AccessRuleKind,
  value: string,
  superAdmin: boolean,
): { value: string; superAdmin: boolean } {
  const v = value.trim().toLowerCase();
  if (kind === "domain") {
    const domain = v.replace(/^@/, "");
    if (!DOMAIN_RE.test(domain))
      throw new ValidationError("value must be a domain such as warehousejobs.com", { field: "value" });
    if (superAdmin)
      throw new ValidationError("super admin can only be granted to an email rule", { field: "superAdmin" });
    return { value: domain, superAdmin: false };
  }
  return { value: toNormalizedEmail(v), superAdmin };
}

export interface AccessEvaluation {
  allowed: boolean;
  superAdmin: boolean;
}

/**
 * Fail-closed access decision: an active email rule or an active domain rule for the email's exact domain allows
 * sign-in. Super admin = listed in SUPER_ADMIN_EMAILS, or an active email rule with superAdmin.
 */
export function evaluateAccess(
  email: string,
  rules: readonly AccessRule[],
  envSuperAdmins: readonly string[],
): AccessEvaluation {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return { allowed: false, superAdmin: false };
  const domain = e.slice(at + 1);
  const active = rules.filter((r) => r.active);
  const emailRule = active.find((r) => r.kind === "email" && r.value === e);
  const envSuper = envSuperAdmins.includes(e);
  const allowed = envSuper || !!emailRule || active.some((r) => r.kind === "domain" && r.value === domain);
  return { allowed, superAdmin: allowed && (envSuper || emailRule?.superAdmin === true) };
}

/** Number of distinct super admins after applying the rules (env super admins always count). */
export function countSuperAdmins(rules: readonly AccessRule[], envSuperAdmins: readonly string[]): number {
  const emails = new Set(envSuperAdmins);
  for (const r of rules) if (r.active && r.kind === "email" && r.superAdmin) emails.add(r.value);
  return emails.size;
}
