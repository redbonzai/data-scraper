import { mock } from "jest-mock-extended";
import { AuditLogController } from "@core/audit/audit-log.controller";
import type { AuditService } from "@core/audit";
import { ProvidersController } from "@core/config/providers.controller";
import { TransactionRunner, type PrismaService } from "@core/database";
import { makeProvidersConfig } from "@test/helpers/providers-config";

describe("core HTTP controllers and transaction runner", () => {
  it("delegates", async () => {
    const audit = mock<AuditService>();
    await new AuditLogController(audit).list({ action: "x" });
    expect(audit.list).toHaveBeenCalledWith({ action: "x" });
    expect(new ProvidersController(makeProvidersConfig()).list().length).toBeGreaterThan(3);
    const prisma = {
      $transaction: jest.fn((fn: (tx: string) => unknown) => fn("TX")),
    } as unknown as PrismaService;
    expect(
      await new TransactionRunner(prisma).run(async (tx) =>
        tx === ("TX" as unknown) ? "ran in TX" : "wrong tx",
      ),
    ).toBe("ran in TX");
  });
});
