import { Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "@core/audit";
import { ProvidersConfigService, type Env } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { ConflictError, NotFoundError } from "@core/error";
import { parseEmailList } from "@core/types";
import { ACCESS_RULE_REPOSITORY } from "../admin-access.tokens.js";
import {
  countSuperAdmins,
  normalizeRule,
  type AccessRule,
  type AccessRuleKind,
  type NewAccessRule,
} from "../domain/access-rule.js";
import { accessRuleChanged } from "../events/access-rule-changed.event.js";
import { AccessRuleRepository } from "../repositories/access-rule.repository.js";

export interface CreateAccessRuleInput {
  kind: AccessRuleKind;
  value: string;
  superAdmin?: boolean;
  note?: string;
}

export interface UpdateAccessRuleInput {
  active?: boolean;
  superAdmin?: boolean;
  note?: string | null;
}

/** Manages who may sign in. Every change is audited and published as AccessRuleChanged. */
@Injectable()
export class AccessRulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AccessRulesService.name);
  private listeners: (() => void)[] = [];

  constructor(
    @Inject(ACCESS_RULE_REPOSITORY) private readonly rules: AccessRuleRepository,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly providers: ProvidersConfigService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Called by the policy cache so rule changes take effect immediately. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  envSuperAdmins(): string[] {
    return parseEmailList(this.config.get("SUPER_ADMIN_EMAILS", { infer: true }));
  }

  /** Seeds rules from providers.yaml (domains) and env (exceptions, super admins). Never re-activates a rule an admin turned off. */
  async onApplicationBootstrap(): Promise<void> {
    const superAdmins = this.envSuperAdmins();
    const exceptions = parseEmailList(this.config.get("ADMIN_EMAIL_EXCEPTIONS", { infer: true }));
    const seed: NewAccessRule[] = [
      ...this.providers.config.auth.allowed_domains.map((d) => ({
        kind: "domain" as const,
        value: normalizeRule("domain", d, false).value,
        superAdmin: false,
        note: "config/providers.yaml auth.allowed_domains",
        source: "config" as const,
        createdBy: null,
      })),
      ...[...new Set([...superAdmins, ...exceptions])].map((email) => ({
        kind: "email" as const,
        value: email,
        superAdmin: superAdmins.includes(email),
        note: superAdmins.includes(email) ? "SUPER_ADMIN_EMAILS" : "ADMIN_EMAIL_EXCEPTIONS",
        source: "env" as const,
        createdBy: null,
      })),
    ];
    const created = await this.rules.createMissing(seed);
    for (const email of superAdmins) {
      const rule = await this.rules.findByValue("email", email);
      if (rule && !rule.superAdmin) await this.rules.update(rule.id, { superAdmin: true });
    }
    if (created) this.logger.log(`Seeded ${created} access rule(s) from config and environment`);
    this.notify();
  }

  list(filter: { active?: boolean; kind?: AccessRuleKind } = {}): Promise<AccessRule[]> {
    return this.rules.findAll(filter);
  }

  async create(input: CreateAccessRuleInput, actor: string): Promise<AccessRule> {
    const { value, superAdmin } = normalizeRule(input.kind, input.value, input.superAdmin ?? false);
    const rule = await this.tx.run(async (tx) => {
      const existing = await this.rules.findByValue(input.kind, value, tx);
      if (existing) throw new ConflictError("Access rule already exists", { id: existing.id });
      const created = await this.rules.create(
        {
          kind: input.kind,
          value,
          superAdmin,
          note: input.note?.trim() || null,
          source: "ui",
          createdBy: actor,
        },
        tx,
      );
      await this.audit.record(
        {
          actor,
          action: "access_rule.created",
          entityType: "AccessRule",
          entityId: created.id,
          after: created,
        },
        tx,
      );
      await this.outbox.record(tx, accessRuleChanged(created, "created", actor));
      return created;
    });
    this.notify();
    return rule;
  }

  async update(id: string, input: UpdateAccessRuleInput, actor: string): Promise<AccessRule> {
    const rule = await this.tx.run(async (tx) => {
      const before = await this.rules.findById(id, tx);
      if (!before) throw new NotFoundError("AccessRule", id);
      if (input.superAdmin && before.kind !== "email") normalizeRule("domain", before.value, true); // throws ValidationError
      const patch = {
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.superAdmin !== undefined ? { superAdmin: input.superAdmin } : {}),
        ...(input.note !== undefined ? { note: input.note?.trim() || null } : {}),
      };
      await this.assertSuperAdminRemains(before, { ...before, ...patch });
      const after = await this.rules.update(id, patch, tx);
      await this.audit.record(
        { actor, action: "access_rule.updated", entityType: "AccessRule", entityId: id, before, after },
        tx,
      );
      await this.outbox.record(tx, accessRuleChanged(after, "updated", actor));
      return after;
    });
    this.notify();
    return rule;
  }

  async delete(id: string, actor: string): Promise<void> {
    await this.tx.run(async (tx) => {
      const before = await this.rules.findById(id, tx);
      if (!before) throw new NotFoundError("AccessRule", id);
      if (before.source !== "ui")
        throw new ConflictError(
          `Rules from ${before.source === "env" ? "the environment" : "config"} can be deactivated, not deleted`,
        );
      await this.assertSuperAdminRemains(before, { ...before, active: false });
      await this.rules.delete(id, tx);
      await this.audit.record(
        { actor, action: "access_rule.deleted", entityType: "AccessRule", entityId: id, before },
        tx,
      );
      await this.outbox.record(tx, accessRuleChanged(before, "deleted", actor));
    });
    this.notify();
  }

  private async assertSuperAdminRemains(before: AccessRule, after: AccessRule): Promise<void> {
    if (!(before.active && before.superAdmin) || (after.active && after.superAdmin)) return;
    const all = await this.rules.findAll();
    const remaining = countSuperAdmins(
      all.map((r) => (r.id === after.id ? after : r)),
      this.envSuperAdmins(),
    );
    if (remaining === 0) throw new ConflictError("At least one super admin must remain");
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }
}
