import { Injectable } from "@nestjs/common";
import { PrismaService, type Tx } from "./prisma.service.js";

/** Runs a unit of work in one database transaction (state change + audit + outbox events together). */
@Injectable()
export class TransactionRunner {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(tx));
  }
}
