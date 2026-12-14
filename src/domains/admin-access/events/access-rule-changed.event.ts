import { createDomainEvent, type DomainEvent } from "@core/database";
import type { AccessRule } from "../domain/access-rule.js";

export const ACCESS_RULE_CHANGED = "AccessRuleChanged";

export type AccessRuleChangedPayload = {
  change: "created" | "updated" | "deleted";
  kind: AccessRule["kind"];
  value: string;
  active: boolean;
  superAdmin: boolean;
  actor: string | null;
};

export function accessRuleChanged(
  rule: AccessRule,
  change: AccessRuleChangedPayload["change"],
  actor: string | null,
): DomainEvent<AccessRuleChangedPayload> {
  return createDomainEvent(ACCESS_RULE_CHANGED, "AccessRule", rule.id, {
    change,
    kind: rule.kind,
    value: rule.value,
    active: change === "deleted" ? false : rule.active,
    superAdmin: rule.superAdmin,
    actor,
  });
}
