import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "@core/database";
import type { AccessRule, AccessRuleKind, NewAccessRule } from "../domain/access-rule.js";
import { AccessRuleRepository } from "../repositories/access-rule.repository.js";
import { toAccessRule } from "./access-rule.mapper.js";

@Injectable()
export class PrismaAccessRuleRepository extends AccessRuleRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findAll(filter: { active?: boolean; kind?: AccessRuleKind } = {}): Promise<AccessRule[]> {
    const rows = await this.prisma.accessRule.findMany({
      where: {
        ...(filter.active !== undefined ? { active: filter.active } : {}),
        ...(filter.kind ? { kind: filter.kind } : {}),
      },
      orderBy: [{ kind: "asc" }, { value: "asc" }],
    });
    return rows.map(toAccessRule);
  }

  async findById(id: string, tx: Tx = this.prisma): Promise<AccessRule | null> {
    const row = await tx.accessRule.findUnique({ where: { id } });
    return row ? toAccessRule(row) : null;
  }

  async findByValue(kind: AccessRuleKind, value: string, tx: Tx = this.prisma): Promise<AccessRule | null> {
    const row = await tx.accessRule.findUnique({ where: { kind_value: { kind, value } } });
    return row ? toAccessRule(row) : null;
  }

  async create(input: NewAccessRule, tx: Tx = this.prisma): Promise<AccessRule> {
    return toAccessRule(await tx.accessRule.create({ data: input }));
  }

  async createMissing(inputs: NewAccessRule[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const res = await this.prisma.accessRule.createMany({ data: inputs, skipDuplicates: true });
    return res.count;
  }

  async update(
    id: string,
    patch: Partial<Pick<AccessRule, "active" | "superAdmin" | "note">>,
    tx: Tx = this.prisma,
  ): Promise<AccessRule> {
    return toAccessRule(await tx.accessRule.update({ where: { id }, data: patch }));
  }

  async delete(id: string, tx: Tx = this.prisma): Promise<void> {
    await tx.accessRule.delete({ where: { id } });
  }
}
