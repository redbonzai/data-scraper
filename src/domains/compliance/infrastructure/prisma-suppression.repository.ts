import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { Suppression, SuppressionKind } from "../domain/suppression.js";
import { SuppressionRepository } from "../repositories/suppression.repository.js";

const toSuppression = (r: Prisma.SuppressionGetPayload<object>): Suppression => ({ ...r });

@Injectable()
export class PrismaSuppressionRepository extends SuppressionRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async list(
    filter: { kind?: SuppressionKind; q?: string },
    skip: number,
    take: number,
  ): Promise<{ rows: Suppression[]; total: number }> {
    const where: Prisma.SuppressionWhereInput = {
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(filter.q ? { value: { contains: filter.q.toLowerCase() } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.suppression.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
      this.prisma.suppression.count({ where }),
    ]);
    return { rows: rows.map(toSuppression), total };
  }

  async all(): Promise<Suppression[]> {
    return (await this.prisma.suppression.findMany()).map(toSuppression);
  }

  async find(kind: SuppressionKind, value: string): Promise<Suppression | null> {
    const r = await this.prisma.suppression.findUnique({ where: { kind_value: { kind, value } } });
    return r ? toSuppression(r) : null;
  }

  async create(s: Omit<Suppression, "id" | "createdAt">, tx: Tx): Promise<Suppression> {
    return toSuppression(await tx.suppression.create({ data: s }));
  }
}
