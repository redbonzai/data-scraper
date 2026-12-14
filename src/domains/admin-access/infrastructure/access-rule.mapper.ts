import type { AccessRule as AccessRuleRow } from "@core/database/prisma-client";
import type { AccessRule } from "../domain/access-rule.js";

export function toAccessRule(row: AccessRuleRow): AccessRule {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    superAdmin: row.superAdmin,
    active: row.active,
    note: row.note,
    source: row.source,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
