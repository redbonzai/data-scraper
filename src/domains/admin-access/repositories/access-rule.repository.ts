import type { Tx } from "@core/database";
import type { AccessRule, AccessRuleKind, NewAccessRule } from "../domain/access-rule.js";

export abstract class AccessRuleRepository {
  abstract findAll(filter?: { active?: boolean; kind?: AccessRuleKind }): Promise<AccessRule[]>;
  abstract findById(id: string, tx?: Tx): Promise<AccessRule | null>;
  abstract findByValue(kind: AccessRuleKind, value: string, tx?: Tx): Promise<AccessRule | null>;
  abstract create(input: NewAccessRule, tx?: Tx): Promise<AccessRule>;
  /** Inserts rules that don't exist yet (by kind + value); existing rules are left untouched. */
  abstract createMissing(inputs: NewAccessRule[]): Promise<number>;
  abstract update(
    id: string,
    patch: Partial<Pick<AccessRule, "active" | "superAdmin" | "note">>,
    tx?: Tx,
  ): Promise<AccessRule>;
  abstract delete(id: string, tx?: Tx): Promise<void>;
}
