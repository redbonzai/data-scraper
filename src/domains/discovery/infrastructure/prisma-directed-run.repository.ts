import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { SearchRunStatus, SearchRunTrigger } from "../domain/search-run.js";
import type { DirectedRun, RunDelta } from "../domain/target-source.js";
import {
  DirectedRunRepository,
  type DirectedRunFilter,
  type UrlCheck,
} from "../repositories/directed-run.repository.js";

const include = { source: { select: { name: true, projectSlug: true } } } as const;

type Row = Prisma.DirectedRunGetPayload<{
  include: { source: { select: { name: true; projectSlug: true } } };
}>;

function toDirectedRun(r: Row): DirectedRun {
  const { source, ...rest } = r;
  return { ...rest, sourceName: source.name, projectSlug: source.projectSlug };
}

@Injectable()
export class PrismaDirectedRunRepository extends DirectedRunRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create(
    input: { sourceId: string; trigger: SearchRunTrigger; requestedBy: string | null },
    tx: Tx,
  ): Promise<DirectedRun> {
    return toDirectedRun(await tx.directedRun.create({ data: input, include }));
  }

  async findById(id: string): Promise<DirectedRun | null> {
    const r = await this.prisma.directedRun.findUnique({ where: { id }, include });
    return r ? toDirectedRun(r) : null;
  }

  async list(
    filter: DirectedRunFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: DirectedRun[]; total: number }> {
    const where = {
      ...(filter.sourceId ? { sourceId: filter.sourceId } : {}),
      ...(filter.projectSlug ? { source: { projectSlug: filter.projectSlug } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.directedRun.findMany({ where, include, orderBy: { createdAt: "desc" }, skip, take }),
      this.prisma.directedRun.count({ where }),
    ]);
    return { rows: rows.map(toDirectedRun), total };
  }

  async findActive(sourceId: string, tx: Tx = this.prisma): Promise<DirectedRun | null> {
    // Serialises concurrent starts for one source until the transaction ends.
    await tx.$queryRaw`SELECT 1 FROM "target_sources" WHERE "id" = ${sourceId}::uuid FOR UPDATE`;
    const r = await tx.directedRun.findFirst({
      where: { sourceId, status: { in: ["queued", "running"] } },
      include,
    });
    return r ? toDirectedRun(r) : null;
  }

  async listUnfinishedIds(): Promise<string[]> {
    const rows = await this.prisma.directedRun.findMany({
      where: { status: { in: ["queued", "running"] } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => r.id);
  }

  async markRunning(id: string, at: Date): Promise<void> {
    await this.prisma.directedRun.updateMany({ where: { id, startedAt: null }, data: { startedAt: at } });
    await this.prisma.directedRun.updateMany({
      where: { id, status: "queued" },
      data: { status: "running" },
    });
  }

  async finish(
    id: string,
    status: SearchRunStatus,
    at: Date,
    message: { error?: string | null; note?: string | null } = {},
  ): Promise<void> {
    await this.prisma.directedRun.update({
      where: { id },
      data: {
        status,
        finishedAt: at,
        error: message.error?.slice(0, 1000) ?? null,
        note: message.note ?? null,
      },
    });
  }

  async count(id: string, delta: RunDelta, tx: Tx = this.prisma): Promise<void> {
    await tx.directedRun.update({
      where: { id },
      data: Object.fromEntries(Object.entries(delta).map(([k, n]) => [k, { increment: n }])),
    });
  }

  async apiRequestsSince(since: Date): Promise<number> {
    const agg = await this.prisma.directedRun.aggregate({
      where: { createdAt: { gte: since } },
      _sum: { apiRequests: true },
    });
    return agg._sum.apiRequests ?? 0;
  }

  async urlFingerprint(sourceId: string, url: string): Promise<string | null> {
    const r = await this.prisma.sourceUrlCheck.findUnique({
      where: { sourceId_url: { sourceId, url } },
      select: { fingerprint: true },
    });
    return r?.fingerprint ?? null;
  }

  async saveUrlCheck(c: UrlCheck, tx: Tx = this.prisma): Promise<void> {
    const data = { fingerprint: c.fingerprint, outcome: c.outcome.slice(0, 200), checkedAt: c.at };
    await tx.sourceUrlCheck.upsert({
      where: { sourceId_url: { sourceId: c.sourceId, url: c.url } },
      create: { sourceId: c.sourceId, url: c.url, ...data },
      update: data,
    });
  }
}
