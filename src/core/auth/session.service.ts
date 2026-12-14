import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { PrismaService } from "../database/prisma.service.js";

export interface SessionRecord {
  id: string;
  adminUserId: string;
  email: string;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export const CLOCK = Symbol("CLOCK");
export type Clock = () => Date;

const TOUCH_INTERVAL_MS = 60_000;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Opaque, revocable admin sessions. Only token hashes are stored. */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: ProvidersConfigService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  private get idleMs(): number {
    return this.providers.config.auth.session_idle_hours * 3_600_000;
  }

  private get absoluteMs(): number {
    return this.providers.config.auth.session_absolute_days * 86_400_000;
  }

  async create(
    adminUserId: string,
    email: string,
    meta: { userAgent?: string; ip?: string } = {},
  ): Promise<{ token: string; expiresAt: Date; id: string }> {
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.absoluteMs);
    const row = await this.prisma.adminSession.create({
      data: {
        tokenHash: hashToken(token),
        adminUserId,
        email,
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        ip: meta.ip ?? null,
      },
    });
    return { token, expiresAt, id: row.id };
  }

  /** Returns the live session for a token, or null if unknown, revoked, idle too long or past its absolute expiry. */
  async resolve(token: string | undefined): Promise<SessionRecord | null> {
    if (!token) return null;
    const s = await this.prisma.adminSession.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!s || s.revokedAt) return null;
    const now = this.now().getTime();
    if (now >= s.expiresAt.getTime() || now - s.lastSeenAt.getTime() >= this.idleMs) return null;
    if (now - s.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      await this.prisma.adminSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date(now) } });
    }
    return s;
  }

  async revoke(id: string): Promise<void> {
    await this.prisma.adminSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: this.now() },
    });
  }
}
