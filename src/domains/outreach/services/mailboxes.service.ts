import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "@core/audit";
import type { Env } from "@core/config";
import { ConfigError, ConflictError, NotFoundError, ValidationError } from "@core/error";
import { ProjectsService } from "@domains/projects";
import { MailProviderError, type MailProvider } from "../adapters/mail-provider.port.js";
import { buildMessage, domainOf, toGmailRaw } from "../domain/message.js";
import type { Mailbox } from "../domain/views.js";
import { TokenCipher } from "../infrastructure/token-cipher.js";
import { MAIL_PROVIDER, MAILBOX_REPOSITORY, OUTREACH_CLOCK } from "../outreach.tokens.js";
import { MailboxRepository } from "../repositories/outreach.repository.js";
import { OutreachLinksService } from "./links.service.js";

const DEV_KEY = Buffer.alloc(32, 42).toString("base64");
const STATE_TTL_MS = 10 * 60_000;
export const MAILBOX_STATE_COOKIE = "le_mailbox_oauth";

export interface Sender {
  email: string;
  name: string;
  projects: string[];
  mailbox: Mailbox | null;
}

interface StatePayload extends Record<string, unknown> {
  state: string;
  verifier: string;
  email: string;
  admin: string;
  exp: number;
}

export type CallbackResult = { ok: true; email: string } | { ok: false; error: string };

/**
 * Each sender connects their own mailbox (Decision 0016): OAuth with PKCE, the scopes gmail.send and gmail.readonly,
 * and a refresh token stored encrypted. Only addresses listed in a project's outreach.senders can be connected,
 * and only by signing in to that very mailbox.
 */
@Injectable()
export class MailboxesService {
  private readonly logger = new Logger(MailboxesService.name);

  constructor(
    @Inject(MAILBOX_REPOSITORY) private readonly mailboxes: MailboxRepository,
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
    private readonly projects: ProjectsService,
    private readonly links: OutreachLinksService,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** True when GMAIL_FAKE is on: nothing is really sent. */
  get fake(): boolean {
    return this.provider.fake;
  }

  get redirectUri(): string {
    return this.links.appUrl("/api/v1/outreach/mailboxes/google/callback");
  }

  /** Every configured sender, across projects, with its mailbox (if it was ever connected). */
  async senders(): Promise<Sender[]> {
    const bySender = new Map<string, Sender>();
    for (const p of await this.projects.list()) {
      for (const s of (await this.projects.getConfig(p.slug)).outreach.senders) {
        const email = s.email.toLowerCase();
        const entry = bySender.get(email) ?? { email, name: s.name, projects: [], mailbox: null };
        entry.projects.push(p.slug);
        bySender.set(email, entry);
      }
    }
    for (const m of await this.mailboxes.list()) {
      const entry = bySender.get(m.email);
      if (entry) entry.mailbox = m;
    }
    return [...bySender.values()].sort((a, b) => a.email.localeCompare(b.email));
  }

  async find(id: string): Promise<Mailbox> {
    const m = await this.mailboxes.find(id);
    if (!m) throw new NotFoundError("Mailbox", id);
    return m;
  }

  findByEmail(email: string): Promise<Mailbox | null> {
    return this.mailboxes.findByEmail(email);
  }

  /** Starts connecting `email`: the Google URL to send the browser to, and the signed state cookie. */
  async start(email: string, admin: string): Promise<{ url: string; cookie: string }> {
    const address = email.trim().toLowerCase();
    if (!(await this.senders()).some((s) => s.email === address))
      throw new ValidationError(
        `${address} isn't one of the projects' outreach senders (outreach.senders in the project config)`,
        {
          field: "email",
        },
      );
    this.cipher(); // fail before the round trip when the encryption key is missing in production
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const cookie = this.links.signState({
      state,
      verifier,
      email: address,
      admin,
      exp: this.now().getTime() + STATE_TTL_MS,
    } satisfies StatePayload);
    const url = this.provider.authorizationUrl({
      state,
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      loginHint: address,
      redirectUri: this.redirectUri,
    });
    return { url, cookie };
  }

  /** Google redirected back. Verifies the round trip and that the signed-in Google account is the expected mailbox. */
  async callback(
    q: { code?: string; state?: string; error?: string },
    cookie: string | undefined,
    admin: string,
  ): Promise<CallbackResult> {
    const s = this.links.verifyState<StatePayload>(cookie);
    if (!s || !q.state || s.state !== q.state || s.exp < this.now().getTime() || s.admin !== admin)
      return { ok: false, error: "expired" };
    if (q.error || !q.code) return { ok: false, error: q.error === "access_denied" ? "denied" : "failed" };
    let account;
    try {
      account = await this.provider.connect(q.code, s.verifier, this.redirectUri);
    } catch (e) {
      this.logger.warn(`Mailbox connect failed for ${s.email}: ${(e as Error).message}`);
      return { ok: false, error: "failed" };
    }
    if (account.email !== s.email || !account.emailVerified) return { ok: false, error: "wrong_account" };
    if (!this.provider.fake && !account.scopes.some((x) => x.endsWith("/gmail.send")))
      return { ok: false, error: "missing_permission" };
    const { historyId } = await this.provider.profile(account.refreshToken);
    const m = await this.mailboxes.connect({
      email: account.email,
      refreshTokenEncrypted: this.cipher().encrypt(account.refreshToken),
      scopes: account.scopes,
      historyId,
      connectedBy: admin,
      connectedAt: this.now(),
    });
    await this.audit.record({
      actor: admin,
      action: "outreach.mailbox.connect",
      entityType: "OutreachMailbox",
      entityId: m.id,
      after: { email: m.email, scopes: m.scopes },
    });
    return { ok: true, email: m.email };
  }

  async disconnect(id: string, actor: string): Promise<Mailbox> {
    const m = await this.find(id);
    const token = await this.token(m);
    if (token)
      await this.provider
        .revoke(token)
        .catch((e: unknown) => this.logger.warn(`Revoke failed for ${m.email}: ${String(e)}`));
    const after = await this.mailboxes.update(id, {
      status: "disconnected",
      refreshTokenEncrypted: null,
      lastError: null,
    });
    await this.audit.record({
      actor,
      action: "outreach.mailbox.disconnect",
      entityType: "OutreachMailbox",
      entityId: id,
      before: { status: m.status },
      after: { status: after.status },
    });
    return after;
  }

  /** Sends one short test email from the mailbox to the signed-in admin (an address they control). */
  async testSend(id: string, admin: string): Promise<{ to: string }> {
    const m = await this.find(id);
    const token = await this.token(m);
    if (!token) throw new ConflictError(`${m.email} isn't connected; connect it first`);
    const raw = toGmailRaw(
      buildMessage({
        from: { email: m.email, name: null },
        to: { email: admin, name: null },
        subject: "Lead Engine test email",
        text: `This is a test from Lead Engine, sent through ${m.email}.\n\nIf you can read it, the mailbox is connected and sending works.`,
        messageId: `test-${randomBytes(8).toString("hex")}@${domainOf(m.email)}`,
        unsubscribeUrl: null,
        date: this.now(),
      }),
    );
    try {
      await this.provider.send(token, raw);
    } catch (e) {
      await this.recordFailure(m, e);
      throw e instanceof MailProviderError ? new ConflictError(e.message) : e;
    }
    await this.audit.record({
      actor: admin,
      action: "outreach.mailbox.test_send",
      entityType: "OutreachMailbox",
      entityId: id,
      after: { to: admin },
    });
    return { to: admin };
  }

  /** The decrypted refresh token of a connected mailbox, or null (not connected, or the key changed). */
  async token(m: Mailbox): Promise<string | null> {
    const encrypted = await this.mailboxes.tokenOf(m.id);
    if (!encrypted) return null;
    const plain = this.cipher().decrypt(encrypted);
    if (!plain) {
      await this.mailboxes.update(m.id, {
        status: "needs_reconnect",
        lastError: "The stored permission can't be read (encryption key changed); connect again",
      });
      return null;
    }
    return plain;
  }

  /** Records a provider failure on the mailbox; an auth failure means the owner must connect again. */
  async recordFailure(m: Mailbox, e: unknown): Promise<void> {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof MailProviderError && e.kind === "auth") {
      await this.mailboxes.update(m.id, { status: "needs_reconnect", lastError: message.slice(0, 300) });
      await this.audit.record({
        actor: null,
        action: "outreach.mailbox.needs_reconnect",
        entityType: "OutreachMailbox",
        entityId: m.id,
        after: { error: message.slice(0, 300) },
      });
    } else await this.mailboxes.update(m.id, { lastError: message.slice(0, 300) });
  }

  markSent(m: Mailbox): Promise<Mailbox> {
    return this.mailboxes.update(m.id, { lastSentAt: this.now(), lastError: null });
  }

  markSynced(m: Mailbox, historyId: string): Promise<Mailbox> {
    return this.mailboxes.update(m.id, { historyId, lastSyncAt: this.now(), lastError: null });
  }

  async connected(): Promise<Mailbox[]> {
    return (await this.mailboxes.list()).filter((m) => m.status === "connected");
  }

  private cipher(): TokenCipher {
    const key = this.config.get("TOKEN_ENCRYPTION_KEY", { infer: true });
    if (key) return new TokenCipher(key);
    if (this.config.get("NODE_ENV", { infer: true }) === "production")
      throw new ConfigError("TOKEN_ENCRYPTION_KEY must be set before a mailbox can be connected");
    return new TokenCipher(DEV_KEY);
  }
}
