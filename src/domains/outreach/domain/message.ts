/**
 * Builds the RFC 5322 message Gmail sends: plain text, UTF-8, with the one-click unsubscribe headers
 * (RFC 2369 List-Unsubscribe, RFC 8058 List-Unsubscribe-Post). Pure. Header values never contain CR or LF,
 * so text from drafts can't add headers.
 */

export interface Address {
  email: string;
  name?: string | null;
}

export interface OutgoingMessage {
  from: Address;
  to: Address;
  subject: string;
  /** Full text, footer included. */
  text: string;
  /** Without angle brackets, e.g. "3f2…@warehousejobs.com". */
  messageId: string;
  unsubscribeUrl: string | null;
  date: Date;
}

const EMAIL = /^[^\s@<>()",;:\\[\]]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** Removes line breaks and other control characters from a header value. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point: it strips CR/LF injection
export const headerSafe = (v: string): string => v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

/** RFC 2047 encoded-word when the value isn't plain ASCII. */
export function encodeWord(v: string): string {
  const clean = headerSafe(v);
  return /^[\x20-\x7e]*$/.test(clean)
    ? clean
    : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

export function formatAddress(a: Address): string {
  const email = headerSafe(a.email);
  if (!EMAIL.test(email)) throw new Error(`Not a valid email address: ${email}`);
  if (!a.name) return `<${email}>`;
  const name = headerSafe(a.name);
  return /^[\x20-\x7e]*$/.test(name)
    ? `"${name.replace(/["\\]/g, "\\$&")}" <${email}>`
    : `${encodeWord(name)} <${email}>`;
}

/** The domain part of an address, for building our Message-ID. */
export const domainOf = (email: string): string => email.split("@")[1]?.toLowerCase() ?? "localhost";

/** base64 body wrapped at 76 characters (RFC 2045). */
const wrap = (b64: string) => b64.replace(/.{1,76}/g, (l) => `${l}\r\n`);

export function buildMessage(m: OutgoingMessage): string {
  const headers = [
    `From: ${formatAddress(m.from)}`,
    `To: ${formatAddress(m.to)}`,
    `Subject: ${encodeWord(m.subject)}`,
    `Date: ${m.date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${headerSafe(m.messageId)}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  if (m.unsubscribeUrl) {
    headers.push(
      `List-Unsubscribe: <${headerSafe(m.unsubscribeUrl)}>`,
      "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
    );
  }
  const body = m.text.replace(/\r?\n/g, "\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${wrap(Buffer.from(body, "utf8").toString("base64"))}`;
}

/** Gmail's API takes the whole message base64url-encoded. */
export const toGmailRaw = (message: string): string => Buffer.from(message, "utf8").toString("base64url");
