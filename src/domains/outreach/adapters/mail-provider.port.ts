/** A mailbox provider (Gmail today). Every call takes the mailbox's refresh token; nothing here stores it. */

export const GMAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
] as const;

export class MailProviderError extends Error {
  constructor(
    message: string,
    /** "auth": the token no longer works, the owner must connect again. "retry": try later. "permanent": give up. */
    readonly kind: "auth" | "retry" | "permanent",
  ) {
    super(message);
    this.name = "MailProviderError";
  }
}

export interface ConnectedAccount {
  email: string;
  emailVerified: boolean;
  refreshToken: string;
  scopes: string[];
}

export interface SentMessage {
  messageId: string;
  threadId: string;
}

export interface InboxMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string | null;
  subject: string | null;
  autoSubmitted: string | null;
  precedence: string | null;
  failedRecipients: string | null;
  contentType: string | null;
}

export type HistoryPage =
  | { expired: false; historyId: string; messageIds: string[] }
  /** The start id is too old (Gmail keeps about a week); start again from `historyId`. */
  | { expired: true; historyId: string };

export interface MailProvider {
  readonly fake: boolean;
  authorizationUrl(p: {
    state: string;
    codeChallenge: string;
    loginHint: string;
    redirectUri: string;
  }): string;
  connect(code: string, codeVerifier: string, redirectUri: string): Promise<ConnectedAccount>;
  /** The mailbox's address and current history id. */
  profile(refreshToken: string): Promise<{ email: string; historyId: string }>;
  /** `raw`: the whole RFC 5322 message, base64url. */
  send(refreshToken: string, raw: string): Promise<SentMessage>;
  /** Finds a message we sent earlier by its Message-ID header (makes retried sends safe). */
  findByMessageIdHeader(refreshToken: string, messageIdHeader: string): Promise<SentMessage | null>;
  /** Messages added to the inbox since `startHistoryId`, all pages. */
  history(refreshToken: string, startHistoryId: string): Promise<HistoryPage>;
  message(refreshToken: string, id: string): Promise<InboxMessage>;
  revoke(refreshToken: string): Promise<void>;
}

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;
