import { Inject, Injectable } from "@nestjs/common";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import type { AdminUserView } from "@core/auth";
import { ADMIN_USER_REPOSITORY } from "../admin-access.tokens.js";
import { AdminUserRepository } from "../repositories/admin-user.repository.js";
import { AccessPolicyService } from "./access-policy.service.js";

@Injectable()
export class AdminUsersService {
  constructor(
    @Inject(ADMIN_USER_REPOSITORY) private readonly users: AdminUserRepository,
    private readonly policy: AccessPolicyService,
  ) {}

  async list(page?: number, pageSize?: number): Promise<PaginatedResult<AdminUserView>> {
    const p = toPagination(page, pageSize);
    const { rows, total } = await this.users.list(p.skip, p.take);
    const data = await Promise.all(
      rows.map(async (u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        pictureUrl: u.pictureUrl,
        superAdmin: (await this.policy.evaluate(u.email)).superAdmin,
        lastSignInAt: u.lastSignInAt,
        createdAt: u.createdAt,
      })),
    );
    return paginate(data, total, p);
  }
}
