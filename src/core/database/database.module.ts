import { Global, Module } from "@nestjs/common";
import { OutboxService } from "./outbox.service.js";
import { PrismaService } from "./prisma.service.js";
import { TransactionRunner } from "./transaction-runner.js";

@Global()
@Module({
  providers: [PrismaService, OutboxService, TransactionRunner],
  exports: [PrismaService, OutboxService, TransactionRunner],
})
export class DatabaseModule {}
