/**
 * Implemented by the admin-access context (core ← domains dependency inversion, docs/agent/standards/common/architecture.md).
 * core/auth asks it who may sign in; it never reads access rules itself.
 */
export interface AccessDecision {
  allowed: boolean;
  superAdmin: boolean;
}

export interface GoogleProfile {
  email: string;
  sub: string;
  name: string | null;
  pictureUrl: string | null;
}

export interface AdminUserView {
  id: string;
  email: string;
  name: string | null;
  pictureUrl: string | null;
  superAdmin: boolean;
  lastSignInAt: Date | null;
  createdAt: Date;
}

export abstract class AccessPolicyPort {
  abstract evaluate(email: string): Promise<AccessDecision>;
  /** Creates or updates the admin user on a successful sign-in. Returns the admin user id. */
  abstract recordSignIn(profile: GoogleProfile): Promise<string>;
  abstract findAdminUser(id: string): Promise<AdminUserView | null>;
}

export const ACCESS_POLICY = Symbol("ACCESS_POLICY");
