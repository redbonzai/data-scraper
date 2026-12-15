import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import { Prisma } from "@core/database/prisma-client";
import { jobAdapterSchema } from "@domains/projects";
import type { TargetSource } from "../domain/target-source.js";
import {
  TargetSourceRepository,
  type NewTargetSource,
  type TargetSourcePatch,
} from "../repositories/target-source.repository.js";

type Row = Prisma.TargetSourceGetPayload<object>;

function toTargetSource(r: Row): TargetSource {
  const { adapter, ...rest } = r;
  return { ...rest, adapter: adapter === null ? null : jobAdapterSchema.parse(adapter) };
}

/** Prisma needs DbNull, not null, to clear a JSON column. */
const json = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

@Injectable()
export class PrismaTargetSourceRepository extends TargetSourceRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findById(id: string, tx: Tx = this.prisma): Promise<TargetSource | null> {
    const r = await tx.targetSource.findUnique({ where: { id } });
    return r ? toTargetSource(r) : null;
  }

  async findByName(projectSlug: string, name: string, tx: Tx = this.prisma): Promise<TargetSource | null> {
    const r = await tx.targetSource.findUnique({ where: { projectSlug_name: { projectSlug, name } } });
    return r ? toTargetSource(r) : null;
  }

  async listByProject(projectSlug: string): Promise<TargetSource[]> {
    const rows = await this.prisma.targetSource.findMany({
      where: { projectSlug },
      orderBy: { name: "asc" },
    });
    return rows.map(toTargetSource);
  }

  async listAll(): Promise<TargetSource[]> {
    return (await this.prisma.targetSource.findMany({ orderBy: { createdAt: "asc" } })).map(toTargetSource);
  }

  async create(input: NewTargetSource, tx: Tx): Promise<TargetSource> {
    return toTargetSource(await tx.targetSource.create({ data: { ...input, adapter: json(input.adapter) } }));
  }

  async update(id: string, patch: TargetSourcePatch, tx: Tx = this.prisma): Promise<TargetSource> {
    const { adapter, ...rest } = patch;
    return toTargetSource(
      await tx.targetSource.update({
        where: { id },
        data: { ...rest, ...(adapter === undefined ? {} : { adapter: json(adapter) }) },
      }),
    );
  }
}
