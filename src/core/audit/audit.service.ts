import { Injectable } from "@nestjs/common";
import type { Prisma } from "../database/prisma-client.js";
import { PrismaService, type Tx } from "../database/prisma.service.js";
import { paginate, toPagination, type PaginatedResult } from "../types.js";

export interface AuditEntryInput {
  actor: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

export interface AuditEntry {
  id: string;
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

export interface AuditQuery {
  page?: number;
  pageSize?: number;
  action?: string;
  entityType?: string;
  actor?: string;
}

const json = (v: unknown): Prisma.InputJsonValue | undefined =>
  v === undefined || v === null ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

/** Append-only audit trail. Pass `tx` to record inside the caller's transaction. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntryInput, tx: Tx = this.prisma): Promise<void> {
    const before = json(entry.before);
    const after = json(entry.after);
    await tx.auditLog.create({
      data: {
        actor: entry.actor,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
      },
    });
  }

  async list(q: AuditQuery): Promise<PaginatedResult<AuditEntry>> {
    const p = toPagination(q.page, q.pageSize);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: q.action } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.actor ? { actor: q.actor } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: p.skip, take: p.take }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginate(
      rows.map((r) => ({ ...r, before: r.before ?? null, after: r.after ?? null })),
      total,
      p,
    );
  }
}
