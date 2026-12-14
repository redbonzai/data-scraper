import { queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "./api-client";
import type { Me } from "./types";

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: () => api<Me>("GET", "/v1/me"),
  staleTime: 60_000,
  // The sign-in check runs before every screen; fail fast so the admin sees why instead of a blank page.
  retry: false,
});

/** The signed-in admin. Only used under the app layout, whose loader guarantees the data is present. */
export function useMe(): Me {
  const { data } = useQuery(meQuery);
  if (!data) throw new Error("useMe() used outside the signed-in layout");
  return data;
}

/** Full-page navigation to the API, which redirects to Google. */
export function googleSignInUrl(returnTo: string): string {
  return `/api/v1/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
}

export const SIGN_IN_ERRORS: Record<string, string> = {
  not_allowed: "That Google account isn't on the access list. Ask a super admin to add your email or domain.",
  unverified: "Google hasn't verified that email address. Verify it with Google, then try again.",
  state: "The sign-in link expired or was opened in a different browser. Please try again.",
  google: "Google didn't complete the sign-in. Please try again.",
  not_configured: "Google sign-in isn't configured on this server yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET.",
};

/** Keep returnTo on-site: a path, never a protocol-relative or absolute URL. */
export function safeReturnTo(v: unknown): string {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/";
}
