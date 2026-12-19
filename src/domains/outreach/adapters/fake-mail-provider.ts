import { randomUUID } from "node:crypto";
import type {
  ConnectedAccount,
  HistoryPage,
  InboxMessage,
  MailProvider,
  SentMessage,
} from "./mail-provider.port.js";

/**
 * Development and tests (GMAIL_FAKE=true): a mailbox in memory. Nothing leaves the process. Connecting skips Google:
 * the authorization URL points straight back at the callback with `code=fake:<email>`. Tests can deliver replies and
 * bounces with `deliver()`.
 */
export class FakeMailProvider implements MailProvider {
  readonly fake = true;
  readonly sent: {
    refreshToken: string;
    raw: string;
    messageId: string;
    threadId: string;
    messageIdHeader: string | null;
  }[] = [];
  private readonly inbox: (InboxMessage & { historyId: number })[] = [];
  private historyCounter = 1000;
  readonly revoked: string[] = [];
  /** Set to make the next calls fail, e.g. new MailProviderError("…", "auth"). */
  failNext: Error | null = null;

  authorizationUrl(p: { state: string; loginHint: string; redirectUri: string }): string {
    const q = new URLSearchParams({ state: p.state, code: `fake:${p.loginHint}` });
    return `${p.redirectUri}?${q.toString()}`;
  }

  connect(code: string): Promise<ConnectedAccount> {
    const email = code.startsWith("fake:") ? code.slice(5).toLowerCase() : "unknown@example.com";
    return Promise.resolve({
      email,
      emailVerified: true,
      refreshToken: `fake-refresh-${email}`,
      scopes: ["gmail.send", "gmail.readonly"],
    });
  }

  profile(refreshToken: string): Promise<{ email: string; historyId: string }> {
    return this.run(() => ({
      email: refreshToken.replace(/^fake-refresh-/, ""),
      historyId: String(this.historyCounter),
    }));
  }

  send(refreshToken: string, raw: string): Promise<SentMessage> {
    return this.run(() => {
      const text = Buffer.from(raw, "base64url").toString("utf8");
      const header = /^Message-ID: <([^>]+)>/im.exec(text)?.[1] ?? null;
      const m = {
        refreshToken,
        raw,
        messageId: `msg-${randomUUID()}`,
        threadId: `thr-${randomUUID()}`,
        messageIdHeader: header,
      };
      this.sent.push(m);
      return { messageId: m.messageId, threadId: m.threadId };
    });
  }

  findByMessageIdHeader(_refreshToken: string, header: string): Promise<SentMessage | null> {
    return this.run(() => {
      const m = this.sent.find((s) => s.messageIdHeader === header);
      return m ? { messageId: m.messageId, threadId: m.threadId } : null;
    });
  }

  history(_refreshToken: string, startHistoryId: string): Promise<HistoryPage> {
    return this.run(() => {
      const start = Number(startHistoryId);
      const ids = this.inbox.filter((m) => m.historyId > start).map((m) => m.id);
      return { expired: false as const, historyId: String(this.historyCounter), messageIds: ids };
    });
  }

  message(_refreshToken: string, id: string): Promise<InboxMessage> {
    return this.run(() => {
      const m = this.inbox.find((x) => x.id === id);
      if (!m) throw new Error(`No fake message ${id}`);
      const { historyId: _h, ...rest } = m;
      return rest;
    });
  }

  revoke(refreshToken: string): Promise<void> {
    this.revoked.push(refreshToken);
    return Promise.resolve();
  }

  /** Test helper: a message arrives in the inbox (a reply, an out-of-office or a bounce). */
  deliver(m: Partial<InboxMessage> & { threadId: string }): InboxMessage {
    const msg = {
      id: `in-${randomUUID()}`,
      labelIds: ["INBOX"],
      from: null,
      subject: null,
      autoSubmitted: null,
      precedence: null,
      failedRecipients: null,
      contentType: null,
      ...m,
      historyId: ++this.historyCounter,
    };
    this.inbox.push(msg);
    const { historyId: _h, ...rest } = msg;
    return rest;
  }

  /** Runs a fake call as a real provider would: failures arrive as rejected promises. */
  private run<T>(fn: () => T): Promise<T> {
    const e = this.failNext;
    if (e) {
      this.failNext = null;
      return Promise.reject(e);
    }
    try {
      return Promise.resolve(fn());
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }
}
