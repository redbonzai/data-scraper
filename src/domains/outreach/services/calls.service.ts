import { Inject, Injectable } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { ConflictError, NotFoundError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { SuppressionsService } from "@domains/compliance";
import type { Call, CallOutcome } from "../domain/views.js";
import { OUTREACH_CLOCK, OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";

/** The call list: a person dials, then records how it went. "Do not call" puts the number on the suppression list. */
@Injectable()
export class CallsService {
  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    private readonly suppressions: SuppressionsService,
    private readonly audit: AuditService,
    @Inject(OUTREACH_CLOCK) private readonly now: () => Date,
  ) {}

  async list(
    f: { campaignId?: string; outcome?: CallOutcome | "open" },
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<Call>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.repo.listCalls(f, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async record(
    id: string,
    change: { outcome: CallOutcome | null; notes?: string | null },
    actor: string | null,
  ): Promise<Call> {
    const before = await this.repo.findCall(id);
    if (!before) throw new NotFoundError("Call", id);
    const after = await this.repo.updateCall(id, {
      outcome: change.outcome,
      notes: change.notes === undefined ? before.notes : change.notes?.trim() || null,
      calledBy: change.outcome ? actor : null,
      calledAt: change.outcome ? this.now() : null,
    });
    if (change.outcome === "do_not_call")
      await this.suppressions
        .create(
          { kind: "phone", value: before.phone, reason: `Asked not to be called (${before.companyName})` },
          actor,
        )
        .catch((e: unknown) => {
          if (!(e instanceof ConflictError)) throw e; // already suppressed
        });
    await this.audit.record({
      actor,
      action: "outreach.call.record",
      entityType: "OutreachCall",
      entityId: id,
      before: { outcome: before.outcome, notes: before.notes },
      after: { outcome: after.outcome, notes: after.notes },
    });
    return after;
  }
}
