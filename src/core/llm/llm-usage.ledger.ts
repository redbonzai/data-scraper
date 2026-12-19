import { Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";

export interface LlmUsageEntry {
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Spend ledger for Claude calls. Shared across API and worker replicas (Postgres), so the cap holds everywhere. */
export abstract class LlmUsageLedger {
  abstract spentSince(from: Date): Promise<number>;
  abstract record(entry: LlmUsageEntry): Promise<void>;
}

@Injectable()
export class PrismaLlmUsageLedger extends LlmUsageLedger {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async spentSince(from: Date): Promise<number> {
    const r = await this.prisma.llmUsage.aggregate({
      where: { createdAt: { gte: from } },
      _sum: { costUsd: true },
    });
    return r._sum.costUsd ?? 0;
  }

  async record(entry: LlmUsageEntry): Promise<void> {
    await this.prisma.llmUsage.create({ data: entry });
  }
}
