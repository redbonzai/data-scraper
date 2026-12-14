import { Inject, Injectable } from "@nestjs/common";
import { AccessPolicyPort, type AccessDecision, type AdminUserView, type GoogleProfile } from "@core/auth";
import { ADMIN_USER_REPOSITORY } from "../admin-access.tokens.js";
import { evaluateAccess, type AccessRule } from "../domain/access-rule.js";
import { AdminUserRepository } from "../repositories/admin-user.repository.js";
import { AccessRulesService } from "./access-rules.service.js";

const CACHE_MS = 5_000;

/** Implements core/auth's AccessPolicyPort. Rules are cached briefly and the cache is dropped on every change. */
@Injectable()
export class AccessPolicyService extends AccessPolicyPort {
  private cache: { rules: AccessRule[]; at: number } | null = null;

  constructor(
    private readonly rules: AccessRulesService,
    @Inject(ADMIN_USER_REPOSITORY) private readonly users: AdminUserRepository,
    private readonly now: () => number = Date.now,
  ) {
    super();
    rules.onChange(() => (this.cache = null));
  }

  async evaluate(email: string): Promise<AccessDecision> {
    if (!this.cache || this.now() - this.cache.at > CACHE_MS) {
      this.cache = { rules: await this.rules.list({ active: true }), at: this.now() };
    }
    return evaluateAccess(email, this.cache.rules, this.rules.envSuperAdmins());
  }

  async recordSignIn(p: GoogleProfile): Promise<string> {
    const user = await this.users.upsertSignIn({
      email: p.email,
      googleSub: p.sub,
      name: p.name,
      pictureUrl: p.pictureUrl,
      at: new Date(this.now()),
    });
    return user.id;
  }

  async findAdminUser(id: string): Promise<AdminUserView | null> {
    const u = await this.users.findById(id);
    if (!u) return null;
    const { superAdmin } = await this.evaluate(u.email);
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      pictureUrl: u.pictureUrl,
      superAdmin,
      lastSignInAt: u.lastSignInAt,
      createdAt: u.createdAt,
    };
  }
}
