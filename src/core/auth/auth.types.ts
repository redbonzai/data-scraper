import type { Request } from "express";

export const SESSION_COOKIE = "le_session";
export const OIDC_COOKIE = "le_oidc";
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "lead-engine";

/** The signed-in admin attached to each authenticated request. */
export interface CurrentAdminUser {
  id: string;
  email: string;
  superAdmin: boolean;
  sessionId: string;
  sessionExpiresAt: Date;
}

export type AuthedRequest = Request & { admin?: CurrentAdminUser };
