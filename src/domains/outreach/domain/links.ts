import { createHmac, timingSafeEqual } from "node:crypto";

export type LinkPurpose = "unsubscribe" | "media-kit";

const sig = (secret: string, purpose: LinkPurpose, id: string) =>
  createHmac("sha256", secret).update(`${purpose}:${id}`).digest("base64url").slice(0, 22);

/** Token for a public link: the draft id and a signature, so nobody can unsubscribe someone else by guessing. */
export function signLink(secret: string, purpose: LinkPurpose, draftId: string): string {
  return `${draftId}.${sig(secret, purpose, draftId)}`;
}

/** The draft id if the token is genuine, otherwise null. */
export function verifyLink(secret: string, purpose: LinkPurpose, token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const id = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const want = Buffer.from(sig(secret, purpose, id));
  return given.length === want.length && timingSafeEqual(given, want) ? id : null;
}
