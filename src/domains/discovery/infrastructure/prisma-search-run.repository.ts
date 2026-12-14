import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { PlannedExecution } from "../domain/search-profile.js";
import type {
  SearchExecution,
  SearchHitView,
  SearchRun,
  SearchRunStatus,
  SearchRunTrigger,
} from "../domain/search-run.js";
import {
  SearchRunRepository,
  type ExecutionResult,
  type RunFilter,
} from "../repositories/search-run.repository.js";
import { runInclude, toSearchHit, toSearchRun } from "./discovery.mapper.js";

@Injectable()
export class PrismaSearchRunRepository extends SearchRunRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create(
    input: {
      profileId: string;
      trigger: SearchRunTrigger;
      requestedBy: string | null;
      plan: PlannedExecution[];
    },
    tx: Tx,
  ): Promise<SearchRun> {
    const run = await tx.searchRun.create({
      data: {
        profileId: input.profileId,
        trigger: input.trigger,
        requestedBy: input.requestedBy,
        queriesPlanned: input.plan.length,
      },
      include: runInclude,
    });
    await tx.searchExecution.createMany({
      data: input.plan.map((p) => ({ runId: run.id, query: p.query, location: p.location })),
    });
    return toSearchRun(run);
  }

  async findById(id: string, tx: Tx = this.prisma): Promise<SearchRun | null> {
    const r = await tx.searchRun.findUnique({ where: { id }, include: runInclude });
    return r ? toSearchRun(r) : null;
  }

  async list(filter: RunFilter, skip: number, take: number): Promise<{ rows: SearchRun[]; total: number }> {
    const where = {
      ...(filter.profileId ? { profileId: filter.profileId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.projectSlug ? { profile: { projectSlug: filter.projectSlug } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.searchRun.findMany({
        where,
        include: runInclude,
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      this.prisma.searchRun.count({ where }),
    ]);
    return { rows: rows.map(toSearchRun), total };
  }

  async findActiveForProfile(profileId: string, tx: Tx = this.prisma): Promise<SearchRun | null> {
    const r = await tx.searchRun.findFirst({
      where: { profileId, status: { in: ["queued", "running"] } },
      include: runInclude,
    });
    return r ? toSearchRun(r) : null;
  }

  async listUnfinishedIds(): Promise<string[]> {
    const rows = await this.prisma.searchRun.findMany({
      where: { status: { in: ["queued", "running"] } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => r.id);
  }

  async markRunning(id: string, at: Date): Promise<void> {
    await this.prisma.searchRun.updateMany({ where: { id, startedAt: null }, data: { startedAt: at } });
    await this.prisma.searchRun.updateMany({ where: { id, status: "queued" }, data: { status: "running" } });
  }

  async finish(id: string, status: SearchRunStatus, at: Date, error: string | null = null): Promise<void> {
    await this.prisma.searchRun.update({ where: { id }, data: { status, finishedAt: at, error } });
  }

  async pendingExecutions(runId: string): Promise<SearchExecution[]> {
    return this.prisma.searchExecution.findMany({
      where: { runId, status: "pending" },
      orderBy: [{ query: "asc" }, { location: "asc" }],
      select: { id: true, runId: true, query: true, location: true },
    });
  }

  async lastExecutedAt(query: string, location: string | null): Promise<Date | null> {
    const r = await this.prisma.searchExecution.findFirst({
      where: { query, location, status: "done" },
      orderBy: { executedAt: "desc" },
      select: { executedAt: true },
    });
    return r?.executedAt ?? null;
  }

  async spentSince(provider: string, since: Date): Promise<number> {
    const agg = await this.prisma.searchExecution.aggregate({
      where: { provider, executedAt: { gte: since } },
      _sum: { costUsd: true },
    });
    return Number(agg._sum.costUsd ?? 0);
  }

  async acceptedDomains(runId: string): Promise<string[]> {
    const rows = await this.prisma.searchHit.findMany({
      where: { runId, decision: "accepted" },
      select: { domain: true },
      distinct: ["domain"],
    });
    return rows.map((r) => r.domain);
  }

  async recordExecution(r: ExecutionResult, tx: Tx): Promise<void> {
    if (r.hits.length)
      await tx.searchHit.createMany({
        data: r.hits.map((h) => ({ ...h, runId: r.runId })),
        skipDuplicates: true,
      });
    await tx.searchExecution.update({
      where: { id: r.executionId },
      data: {
        status: "done",
        provider: r.provider,
        results: r.results,
        credits: r.credits,
        costUsd: r.costUsd,
        executedAt: r.at,
        error: null,
      },
    });
    await tx.searchRun.update({
      where: { id: r.runId },
      data: {
        queriesExecuted: { increment: 1 },
        hits: { increment: r.hits.length },
        hitsAccepted: { increment: r.hits.filter((h) => h.decision === "accepted").length },
        costUsd: { increment: r.costUsd },
      },
    });
  }

  async skipExecution(executionId: string, runId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.searchExecution.update({ where: { id: executionId }, data: { status: "skipped_fresh" } }),
      this.prisma.searchRun.update({ where: { id: runId }, data: { queriesSkippedFresh: { increment: 1 } } }),
    ]);
  }

  async failExecution(executionId: string, provider: string | null, error: string, at: Date): Promise<void> {
    await this.prisma.searchExecution.update({
      where: { id: executionId },
      data: { status: "failed", provider, error: error.slice(0, 1000), executedAt: at },
    });
  }

  async listHits(
    runId: string,
    decision: SearchHitView["decision"] | undefined,
    skip: number,
    take: number,
  ): Promise<{ rows: SearchHitView[]; total: number }> {
    const where = { runId, ...(decision ? { decision } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.searchHit.findMany({
        where,
        orderBy: [{ score: "desc" }, { query: "asc" }, { location: "asc" }, { rank: "asc" }],
        skip,
        take,
      }),
      this.prisma.searchHit.count({ where }),
    ]);
    return { rows: rows.map(toSearchHit), total };
  }
}
