# Unit Testing Standard

## Rules

- Unit specs live in `test/unit/**` and mirror `src/` (`core/`, `domains/<context>/`). Never co-locate specs with source.
- Import the unit under test through path aliases (`@core/*`, `@domains/*`).
- Mock all I/O: repositories (abstract classes) with `jest-mock-extended`, ports with their fake adapters. No real DB, Redis or HTTP.
- Domain functions (value objects, scoring, state machines) are tested directly with no mocks.
- `afterEach(() => jest.clearAllMocks())`.
- Deterministic fixtures: small factory functions (`campaign(overrides)`, `posting(overrides)`) at the top of the spec; a fixed clock injected through the service's optional `now` parameter.
- Coverage ≥ 90% global (statements, branches, lines, functions), enforced in `test/jest-unit.json`.

## Four required categories per public method

1. Happy path
2. Validation (invalid input → `ValidationError`)
3. Edge cases (empty, null, boundary)
4. Error conditions (`NotFoundError`, `ConflictError`, `ForbiddenError`)

## Template

```typescript
import { mock, MockProxy } from "jest-mock-extended";
import { AccessRulesService } from "@domains/admin-access/services/access-rules.service";
import { AccessRuleRepository } from "@domains/admin-access/repositories/access-rule.repository";
import { ConflictError } from "@core/error";

describe("AccessRulesService", () => {
  let repo: MockProxy<AccessRuleRepository>;
  let service: AccessRulesService;

  beforeEach(() => {
    repo = mock<AccessRuleRepository>();
    service = new AccessRulesService(repo, audit);
  });
  afterEach(() => jest.clearAllMocks());

  it("rejects a duplicate rule", async () => {
    repo.findByValue.mockResolvedValue(existingRule);
    await expect(service.create(input, actor)).rejects.toBeInstanceOf(ConflictError);
  });
});
```
