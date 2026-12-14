import { Injectable } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE } from "../database/domain-event.js";
import { PrismaService } from "../database/prisma.service.js";
import { StorageService } from "../storage/storage.service.js";

export interface HealthReport {
  status: "ok" | "degraded";
  version: string;
  checks: { database: "up" | "down"; redis: "up" | "down"; storage: "up" | "down" | "disabled" };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(DOMAIN_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  async check(): Promise<HealthReport> {
    const [database, redis, storage] = await Promise.all([
      this.database(),
      this.redis(),
      this.storage.ping(),
    ]);
    const ok = database === "up" && redis === "up" && storage !== "down";
    return {
      status: ok ? "ok" : "degraded",
      version: process.env.npm_package_version ?? "0.1.0",
      checks: { database, redis, storage },
    };
  }

  private async database(): Promise<"up" | "down"> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return "up";
    } catch {
      return "down";
    }
  }

  private async redis(): Promise<"up" | "down"> {
    try {
      const client = await this.queue.client;
      // BullMQ types its client as a narrow interface; the runtime object is an ioredis client.
      const redis = client as unknown as { ping(): Promise<string> };
      return (await withTimeout(redis.ping(), 2000)) === "PONG" ? "up" : "down";
    } catch {
      return "down";
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
}
