# Naming Conventions

## Files

| Type                    | Pattern                               | Example                                   |
| ----------------------- | ------------------------------------- | ----------------------------------------- |
| Module                  | `{context}.module.ts`                 | `admin-access.module.ts`                  |
| Tokens                  | `{context}.tokens.ts`                 | `admin-access.tokens.ts`                  |
| Service                 | `{name}.service.ts`                   | `access-rules.service.ts`                 |
| Controller              | `{name}.controller.ts`                | `access-rules.controller.ts`              |
| Abstract repository     | `repositories/{entity}.repository.ts` | `access-rule.repository.ts`               |
| Prisma repository       | `infrastructure/prisma-{entity}.repository.ts` | `prisma-access-rule.repository.ts` |
| Mapper                  | `infrastructure/{entity}.mapper.ts`   | `access-rule.mapper.ts`                   |
| Adapter                 | `adapters/{provider}.adapter.ts`      | `serper.adapter.ts`                       |
| DTO                     | `dto/{verb}-{entity}.dto.ts`          | `create-access-rule.dto.ts`               |
| Domain event            | `events/{event-name}.event.ts`        | `access-rule-changed.event.ts`            |
| Unit test               | mirrors source: `{source}.spec.ts`    | `test/unit/domains/admin-access/services/access-rules.service.spec.ts` |
| Integration test        | `{subject}.integration.spec.ts`       | `outbox.integration.spec.ts`              |
| E2E test                | `{route-group}.e2e-spec.ts`           | `access-rules.e2e-spec.ts`                |

## Symbols

| Symbol               | Convention        | Example                                  |
| -------------------- | ----------------- | ---------------------------------------- |
| Classes              | `PascalCase`      | `AccessRulesService`                     |
| Abstract repository  | `{Entity}Repository` | `AccessRuleRepository`                |
| Ports                | `{Capability}Port`   | `SearchProviderPort`                  |
| DI tokens            | `UPPER_SNAKE` Symbol | `ACCESS_RULE_REPOSITORY`              |
| Domain events        | Past tense `PascalCase` | `CompanyDiscovered`                |
| Branded value objects| `PascalCase` type + `to{Type}()` | `RegistrableDomain`, `toRegistrableDomain()` |
| Enum values          | `snake_case` strings in DB/API | `"email"`, `"domain"`        |

## Routes

- `/api/v1/...`, kebab-case, plural resources: `/access-rules`, `/search-profiles`, `/projects/{slug}`.

## Database

- Prisma models `PascalCase`, tables `snake_case` plural via `@@map`, columns `snake_case` via `@map`.
- Every context-owned table name is prefixed by nothing; ownership is documented in `domain-design.md`.

## Ubiquitous language

See the glossary in [`domain-design.md`](../../analysis/domain-design.md). "Lead" is a UI word only.
