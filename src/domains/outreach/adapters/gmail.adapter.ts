import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import {
  GMAIL_SCOPES,
  MailProviderError,
  type ConnectedAccount,
  type HistoryPage,
  type HttpFetch,
  type InboxMessage,
  type MailProvider,
  type SentMessage,
} from "./mail-provider.port.js";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TIMEOUT_MS = 20_000;
const MAX_HISTORY_PAGES = 20;

interface Credentials {
  clientId: string;
  clientSecret: string;
}

/**
 * Gmail REST API through the Google OAuth client the app already uses for sign-in. Access tokens are minted from the
 * mailbox's refresh token for each call and never stored. Errors are typed so callers can tell "reconnect"
 * (invalid_grant, 401/403) from "try later" (429, 5xx, timeouts) from "give up" (other 4xx).
 */
export class GmailAdapter implements MailProvider {
  readonly fake = false;

  constructor(
    private readonly creds: () => Credentials,
    private readonly fetchImpl: HttpFetch = (u, i) => fetch(u, i),
    private readonly oauth: (c: Credentials, redirectUri?: string) => OAuth2Client = (c, redirectUri) =>
      new OAuth2Client({
        clientId: c.clientId,
        clientSecret: c.clientSecret,
        ...(redirectUri ? { redirectUri } : {}),
      }),
  ) {}

  authorizationUrl(p: {
    state: string;
    codeChallenge: string;
    loginHint: string;
    redirectUri: string;
  }): string {
    return this.oauth(this.creds(), p.redirectUri).generateAuthUrl({
      scope: [...GMAIL_SCOPES],
      access_type: "offline", // a refresh token, so the worker can send later
      prompt: "consent", // always return a refresh token, even on reconnect
      include_granted_scopes: false,
      login_hint: p.loginHint,
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
  }

  async connect(code: string, codeVerifier: string, redirectUri: string): Promise<ConnectedAccount> {
    const creds = this.creds();
    const client = this.oauth(creds, redirectUri);
    let tokens;
    try {
      ({ tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri }));
    } catch (e) {
      throw new MailProviderError(`Google refused the sign-in: ${(e as Error).message}`, "permanent");
    }
    if (!tokens.refresh_token) throw new MailProviderError("Google returned no refresh token", "permanent");
    if (!tokens.id_token) throw new MailProviderError("Google returned no ID token", "permanent");
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: creds.clientId });
    const p = ticket.getPayload();
    if (!p?.email) throw new MailProviderError("Google ID token has no email", "permanent");
    return {
      email: p.email.toLowerCase(),
      emailVerified: p.email_verified === true,
      refreshToken: tokens.refresh_token,
      scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean),
    };
  }

  async profile(refreshToken: string): Promise<{ email: string; historyId: string }> {
    const r = (await this.call(refreshToken, "GET", "/profile")) as {
      emailAddress: string;
      historyId: string;
    };
    return { email: r.emailAddress.toLowerCase(), historyId: r.historyId };
  }

  async send(refreshToken: string, raw: string): Promise<SentMessage> {
    const r = (await this.call(refreshToken, "POST", "/messages/send", { raw })) as {
      id: string;
      threadId: string;
    };
    return { messageId: r.id, threadId: r.threadId };
  }

  async findByMessageIdHeader(refreshToken: string, header: string): Promise<SentMessage | null> {
    const q = new URLSearchParams({ q: `rfc822msgid:${header}`, maxResults: "1", includeSpamTrash: "true" });
    const r = (await this.call(refreshToken, "GET", `/messages?${q.toString()}`)) as {
      messages?: { id: string; threadId: string }[];
    };
    const m = r.messages?.[0];
    return m ? { messageId: m.id, threadId: m.threadId } : null;
  }

  async history(refreshToken: string, startHistoryId: string): Promise<HistoryPage> {
    const ids = new Set<string>();
    let pageToken: string | undefined;
    let historyId = startHistoryId;
    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      const q = new URLSearchParams({
        startHistoryId,
        historyTypes: "messageAdded",
        labelId: "INBOX",
        maxResults: "500",
      });
      if (pageToken) q.set("pageToken", pageToken);
      let r: {
        history?: { messagesAdded?: { message: { id: string } }[] }[];
        historyId?: string;
        nextPageToken?: string;
      };
      try {
        r = (await this.call(refreshToken, "GET", `/history?${q.toString()}`)) as typeof r;
      } catch (e) {
        if (e instanceof NotFound)
          return { expired: true, historyId: (await this.profile(refreshToken)).historyId };
        throw e;
      }
      for (const h of r.history ?? []) for (const m of h.messagesAdded ?? []) ids.add(m.message.id);
      if (r.historyId) historyId = r.historyId;
      if (!r.nextPageToken) break;
      pageToken = r.nextPageToken;
    }
    return { expired: false, historyId, messageIds: [...ids] };
  }

  async message(refreshToken: string, id: string): Promise<InboxMessage> {
    const names = ["From", "Subject", "Auto-Submitted", "Precedence", "X-Failed-Recipients", "Content-Type"];
    const q = new URLSearchParams({ format: "metadata" });
    for (const n of names) q.append("metadataHeaders", n);
    const r = (await this.call(
      refreshToken,
      "GET",
      `/messages/${encodeURIComponent(id)}?${q.toString()}`,
    )) as {
      id: string;
      threadId: string;
      labelIds?: string[];
      payload?: { headers?: { name: string; value: string }[] };
    };
    const h = (name: string) =>
      r.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? null;
    return {
      id: r.id,
      threadId: r.threadId,
      labelIds: r.labelIds ?? [],
      from: h("From"),
      subject: h("Subject"),
      autoSubmitted: h("Auto-Submitted"),
      precedence: h("Precedence"),
      failedRecipients: h("X-Failed-Recipients"),
      contentType: h("Content-Type"),
    };
  }

  async revoke(refreshToken: string): Promise<void> {
    const res = await this.fetchImpl("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 400 means already revoked or expired: the goal is met.
    if (!res.ok && res.status !== 400)
      throw new MailProviderError(`Google revoke failed (HTTP ${res.status})`, "retry");
  }

  private async accessToken(refreshToken: string): Promise<string> {
    const client = this.oauth(this.creds());
    client.setCredentials({ refresh_token: refreshToken });
    try {
      const { token } = await client.getAccessToken();
      if (!token) throw new Error("no access token");
      return token;
    } catch (e) {
      const msg = (e as Error).message;
      if (/invalid_grant|unauthorized_client|invalid_client/i.test(msg))
        throw new MailProviderError(
          "Google no longer accepts this mailbox's permission; connect it again",
          "auth",
        );
      throw new MailProviderError(`Couldn't get a Google access token: ${msg}`, "retry");
    }
  }

  private async call(
    refreshToken: string,
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const token = await this.accessToken(refreshToken);
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new MailProviderError(`Gmail didn't answer: ${(e as Error).message}`, "retry");
    }
    if (res.ok) return res.json();
    const detail = await res
      .text()
      .then((t) => t.slice(0, 300))
      .catch(() => "");
    if (res.status === 404) throw new NotFound();
    if (res.status === 401 || res.status === 403) {
      // 403 can also be a rate limit ("rateLimitExceeded", "userRateLimitExceeded").
      if (/rate ?limit/i.test(detail)) throw new MailProviderError("Gmail rate limit", "retry");
      throw new MailProviderError(`Gmail refused access (HTTP ${res.status})`, "auth");
    }
    if (res.status === 429 || res.status >= 500)
      throw new MailProviderError(`Gmail is busy (HTTP ${res.status})`, "retry");
    throw new MailProviderError(`Gmail refused the request (HTTP ${res.status})`, "permanent");
  }
}

class NotFound extends MailProviderError {
  constructor() {
    super("Not found", "permanent");
  }
}
