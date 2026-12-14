import { Inject, Injectable } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { OutboxService, TransactionRunner } from "@core/database";
import { ConflictError, ValidationError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { SUPPRESSION_REPOSITORY } from "../compliance.tokens.js";
import {
  normaliseSuppression,
  SuppressionMatcher,
  type Suppression,
  type SuppressionKind,
} from "../domain/suppression.js";
import { suppressionAdded } from "../events/compliance.events.js";
import { SuppressionRepository } from "../repositories/suppression.repository.js";

/** The do-not-contact list. Adding an entry re-flags matching contact points (leads handles SuppressionAdded). */
@Injectable()
export class SuppressionsService {
  constructor(
    @Inject(SUPPRESSION_REPOSITORY) private readonly suppressions: SuppressionRepository,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async list(
    filter: { kind?: SuppressionKind; q?: string },
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<Suppression>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.suppressions.list(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async create(
    input: { kind: SuppressionKind; value: string; reason: string },
    actor: string | null,
  ): Promise<Suppression> {
    const value = normaliseSuppression(input.kind, input.value);
    if (!value) throw new ValidationError(`Not a valid ${input.kind}: ${input.value}`, { field: "value" });
    const existing = await this.suppressions.find(input.kind, value);
    if (existing) throw new ConflictError(`${value} is already suppressed`, { id: existing.id });
    return this.tx.run(async (tx) => {
      const s = await this.suppressions.create(
        { kind: input.kind, value, reason: input.reason.trim(), createdBy: actor },
        tx,
      );
      await this.audit.record(
        { actor, action: "suppression.create", entityType: "Suppression", entityId: s.id, after: s },
        tx,
      );
      await this.outbox.record(
        tx,
        suppressionAdded({ suppressionId: s.id, kind: s.kind, value: s.value }, s.createdAt),
      );
      return s;
    });
  }

  /** A matcher over the whole list (small: one row per opt-out), for building and re-flagging leads. */
  async matcher(): Promise<SuppressionMatcher> {
    return new SuppressionMatcher(await this.suppressions.all());
  }
}
