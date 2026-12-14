import type { ConfigService } from "@nestjs/config";
import { mock, type MockProxy } from "jest-mock-extended";
import type { AuditService } from "@core/audit";
import type { OutboxService, TransactionRunner } from "@core/database";
import { ConflictError, NotFoundError, ValidationError } from "@core/error";
import {
  AccessRulesController,
  AdminUsersController,
} from "@domains/admin-access/controllers/access-rules.controller";
import {
  countSuperAdmins,
  evaluateAccess,
  normalizeRule,
  type AccessRule,
} from "@domains/admin-access/domain/access-rule";
import { accessRuleChanged } from "@domains/admin-access/events/access-rule-changed.event";
import { toAccessRule } from "@domains/admin-access/infrastructure/access-rule.mapper";
import { AccessRuleRepository } from "@domains/admin-access/repositories/access-rule.repository";
import { AdminUserRepository } from "@domains/admin-access/repositories/admin-user.repository";
import { AccessPolicyService } from "@domains/admin-access/services/access-policy.service";
import { AccessRulesService } from "@domains/admin-access/services/access-rules.service";
import { AdminUsersService } from "@domains/admin-access/services/admin-users.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const t0 = new Date(0);
const rule = (o: Partial<AccessRule>): AccessRule => ({
  id: o.id ?? `r-${o.value}`,
  kind: "email",
  value: "x@y.co",
  superAdmin: false,
  active: true,
  note: null,
  source: "ui",
  createdBy: null,
  createdAt: t0,
  updatedAt: t0,
  ...o,
});

describe("access-rule domain", () => {
  it("normalizes domains and emails", () => {
    expect(normalizeRule("domain", " @WarehouseJobs.com ", false)).toEqual({
      value: "warehousejobs.com",
      superAdmin: false,
    });
    expect(normalizeRule("email", " A@B.co ", true)).toEqual({ value: "a@b.co", superAdmin: true });
    expect(() => normalizeRule("domain", "localhost", false)).toThrow(ValidationError);
    expect(() => normalizeRule("domain", "acme.com", true)).toThrow(/email rule/);
    expect(() => normalizeRule("email", "nope", false)).toThrow(ValidationError);
  });

  it("evaluates access fail-closed", () => {
    const rules = [
      rule({ kind: "domain", value: "warehousejobs.com" }),
      rule({ value: "partner@outside.io" }),
      rule({ value: "boss@outside.io", superAdmin: true }),
      rule({ kind: "domain", value: "old.com", active: false }),
    ];
    expect(evaluateAccess("Ops@WarehouseJobs.com", rules, [])).toEqual({ allowed: true, superAdmin: false });
    expect(evaluateAccess("ops@sub.warehousejobs.com", rules, [])).toEqual({
      allowed: false,
      superAdmin: false,
    });
    expect(evaluateAccess("partner@outside.io", rules, [])).toEqual({ allowed: true, superAdmin: false });
    expect(evaluateAccess("boss@outside.io", rules, [])).toEqual({ allowed: true, superAdmin: true });
    expect(evaluateAccess("a@old.com", rules, [])).toEqual({ allowed: false, superAdmin: false });
    expect(evaluateAccess("owner@x.org", [], ["owner@x.org"])).toEqual({ allowed: true, superAdmin: true });
    expect(evaluateAccess("not-an-email", rules, [])).toEqual({ allowed: false, superAdmin: false });
  });

  it("counts distinct super admins", () => {
    expect(
      countSuperAdmins(
        [
          rule({ value: "a@x.io", superAdmin: true }),
          rule({ value: "b@x.io", superAdmin: true, active: false }),
        ],
        ["a@x.io", "c@x.io"],
      ),
    ).toBe(2);
  });

  it("maps rows and builds events", () => {
    const r = rule({ value: "a@x.io" });
    expect(toAccessRule({ ...r })).toEqual(r);
    expect(accessRuleChanged(r, "deleted", "me").payload).toMatchObject({
      change: "deleted",
      active: false,
      actor: "me",
    });
    expect(accessRuleChanged(r, "created", null).payload.active).toBe(true);
  });
});

describe("AccessRulesService", () => {
  let repo: MockProxy<AccessRuleRepository>;
  let audit: MockProxy<AuditService>;
  let outbox: MockProxy<OutboxService>;
  const tx = { run: <T>(fn: (t: unknown) => Promise<T>) => fn("TX") } as unknown as TransactionRunner;
  const env = (v: Record<string, string | undefined>) =>
    ({ get: (k: string) => v[k] }) as unknown as ConfigService<never, true>;

  function svc(e: Record<string, string | undefined> = { SUPER_ADMIN_EMAILS: "owner@x.org" }) {
    repo = mock<AccessRuleRepository>();
    audit = mock<AuditService>();
    outbox = mock<OutboxService>();
    return new AccessRulesService(repo, tx, outbox, audit, makeProvidersConfig(), env(e));
  }

  it("seeds config domains and env emails without re-activating rules", async () => {
    const s = svc({ SUPER_ADMIN_EMAILS: "owner@x.org", ADMIN_EMAIL_EXCEPTIONS: "partner@y.io, owner@x.org" });
    repo.createMissing.mockResolvedValue(3);
    repo.findByValue.mockResolvedValue(rule({ value: "owner@x.org", superAdmin: false }));
    const listener = jest.fn();
    s.onChange(listener);
    await s.onApplicationBootstrap();
    const seeded = repo.createMissing.mock.calls[0][0];
    expect(seeded.map((r) => [r.kind, r.value, r.superAdmin, r.source])).toEqual([
      ["domain", "warehousejobs.com", false, "config"],
      ["email", "owner@x.org", true, "env"],
      ["email", "partner@y.io", false, "env"],
    ]);
    expect(repo.update).toHaveBeenCalledWith("r-owner@x.org", { superAdmin: true });
    expect(listener).toHaveBeenCalled();
    const quiet = svc({});
    quiet.envSuperAdmins();
    repo.createMissing.mockResolvedValue(0);
    await quiet.onApplicationBootstrap();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("creates a rule with audit and an outbox event in one transaction", async () => {
    const s = svc();
    repo.findByValue.mockResolvedValue(null);
    repo.create.mockImplementation(async (i) => rule({ ...i, id: "new" }));
    const r = await s.create({ kind: "domain", value: "Acme.com", note: "  " }, "owner@x.org");
    expect(repo.create).toHaveBeenCalledWith(
      {
        kind: "domain",
        value: "acme.com",
        superAdmin: false,
        note: null,
        source: "ui",
        createdBy: "owner@x.org",
      },
      "TX",
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "access_rule.created", entityId: "new" }),
      "TX",
    );
    expect(outbox.record).toHaveBeenCalledWith("TX", expect.objectContaining({ name: "AccessRuleChanged" }));
    expect(r.id).toBe("new");
    repo.findByValue.mockResolvedValue(rule({}));
    await expect(s.create({ kind: "email", value: "x@y.co", superAdmin: true }, "o")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("updates rules but never removes the last super admin", async () => {
    const s = svc({});
    const boss = rule({ id: "b", value: "boss@x.io", superAdmin: true });
    repo.findById.mockResolvedValue(boss);
    repo.findAll.mockResolvedValue([boss]);
    await expect(s.update("b", { active: false }, "boss@x.io")).rejects.toThrow(/At least one super admin/);
    repo.findAll.mockResolvedValue([boss, rule({ id: "c", value: "c@x.io", superAdmin: true })]);
    repo.update.mockImplementation(async (_id, p) => ({ ...boss, ...p }));
    expect((await s.update("b", { superAdmin: false, note: " hi " }, "boss@x.io")).superAdmin).toBe(false);
    expect(repo.update).toHaveBeenLastCalledWith("b", { superAdmin: false, note: "hi" }, "TX");
    await s.update("b", { note: null }, "o");
    expect(repo.update).toHaveBeenLastCalledWith("b", { note: null }, "TX");
    repo.findById.mockResolvedValue(null);
    await expect(s.update("zz", { active: true }, "o")).rejects.toBeInstanceOf(NotFoundError);
    repo.findById.mockResolvedValue(rule({ kind: "domain", value: "acme.com" }));
    await expect(s.update("d", { superAdmin: true }, "o")).rejects.toBeInstanceOf(ValidationError);
    repo.findById.mockResolvedValue(rule({ value: "plain@x.io" }));
    await s.update("p", { active: false }, "o");
  });

  it("deletes only UI rules", async () => {
    const s = svc();
    repo.findById.mockResolvedValue(rule({ source: "config" }));
    await expect(s.delete("x", "o")).rejects.toThrow(/config/);
    repo.findById.mockResolvedValue(rule({ source: "env" }));
    await expect(s.delete("x", "o")).rejects.toThrow(/environment/);
    repo.findById.mockResolvedValue(null);
    await expect(s.delete("x", "o")).rejects.toBeInstanceOf(NotFoundError);
    repo.findById.mockResolvedValue(rule({ id: "u" }));
    await s.delete("u", "o");
    expect(repo.delete).toHaveBeenCalledWith("u", "TX");
    expect(outbox.record).toHaveBeenCalledWith(
      "TX",
      expect.objectContaining({ payload: expect.objectContaining({ change: "deleted" }) }),
    );
    repo.findAll.mockResolvedValue([]);
    await s.list({ active: true });
    expect(repo.findAll).toHaveBeenCalledWith({ active: true });
  });
});

describe("AccessPolicyService and AdminUsersService", () => {
  function setup() {
    const rules = mock<AccessRulesService>();
    let listener: () => void = () => undefined;
    rules.onChange.mockImplementation((l) => (listener = l));
    rules.list.mockResolvedValue([rule({ kind: "domain", value: "warehousejobs.com" })]);
    rules.envSuperAdmins.mockReturnValue(["owner@x.org"]);
    const users = mock<AdminUserRepository>();
    let clock = 0;
    const policy = new AccessPolicyService(rules, users, () => clock);
    return { policy, rules, users, invalidate: () => listener(), tick: (ms: number) => (clock += ms) };
  }

  it("caches rules briefly and drops the cache on change", async () => {
    const { policy, rules, invalidate, tick } = setup();
    expect(await policy.evaluate("a@warehousejobs.com")).toEqual({ allowed: true, superAdmin: false });
    await policy.evaluate("b@warehousejobs.com");
    expect(rules.list).toHaveBeenCalledTimes(1);
    invalidate();
    await policy.evaluate("c@warehousejobs.com");
    tick(6000);
    await policy.evaluate("d@warehousejobs.com");
    expect(rules.list).toHaveBeenCalledTimes(3);
  });

  it("records sign-ins and returns admin views", async () => {
    const { policy, users } = setup();
    users.upsertSignIn.mockResolvedValue({ id: "u1" } as never);
    expect(await policy.recordSignIn({ email: "owner@x.org", sub: "s", name: null, pictureUrl: null })).toBe(
      "u1",
    );
    users.findById
      .mockResolvedValueOnce({
        id: "u1",
        email: "owner@x.org",
        googleSub: "s",
        name: "O",
        pictureUrl: null,
        lastSignInAt: t0,
        createdAt: t0,
      })
      .mockResolvedValueOnce(null);
    expect(await policy.findAdminUser("u1")).toMatchObject({ email: "owner@x.org", superAdmin: true });
    expect(await policy.findAdminUser("zz")).toBeNull();
    users.list.mockResolvedValue({
      rows: [
        {
          id: "u1",
          email: "a@warehousejobs.com",
          googleSub: null,
          name: null,
          pictureUrl: null,
          lastSignInAt: null,
          createdAt: t0,
        },
      ],
      total: 1,
    });
    const page = await new AdminUsersService(users, policy).list(1, 10);
    expect(page.data[0]).toMatchObject({ email: "a@warehousejobs.com", superAdmin: false });
  });

  it("controllers delegate to services", async () => {
    const rules = mock<AccessRulesService>();
    const ctrl = new AccessRulesController(rules);
    const admin = { id: "u", email: "o@x.org", superAdmin: true, sessionId: "s", sessionExpiresAt: t0 };
    await ctrl.list({});
    await ctrl.create({ kind: "domain", value: "a.com" }, admin);
    await ctrl.update("id", { active: false }, admin);
    await ctrl.delete("id", admin);
    expect(rules.create).toHaveBeenCalledWith({ kind: "domain", value: "a.com" }, "o@x.org");
    expect(rules.delete).toHaveBeenCalledWith("id", "o@x.org");
    const users = mock<AdminUsersService>();
    await new AdminUsersController(users).list({ page: 2 });
    expect(users.list).toHaveBeenCalledWith(2, undefined);
  });
});
