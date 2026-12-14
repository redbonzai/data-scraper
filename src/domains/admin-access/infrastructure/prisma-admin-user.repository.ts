import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { AdminUser } from "../domain/admin-user.js";
import { AdminUserRepository } from "../repositories/admin-user.repository.js";

@Injectable()
export class PrismaAdminUserRepository extends AdminUserRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  upsertSignIn(p: {
    email: string;
    googleSub: string;
    name: string | null;
    pictureUrl: string | null;
    at: Date;
  }): Promise<AdminUser> {
    return this.prisma.adminUser.upsert({
      where: { email: p.email },
      create: {
        email: p.email,
        googleSub: p.googleSub,
        name: p.name,
        pictureUrl: p.pictureUrl,
        lastSignInAt: p.at,
      },
      update: { googleSub: p.googleSub, name: p.name, pictureUrl: p.pictureUrl, lastSignInAt: p.at },
    });
  }

  findById(id: string): Promise<AdminUser | null> {
    return this.prisma.adminUser.findUnique({ where: { id } });
  }

  async list(skip: number, take: number): Promise<{ rows: AdminUser[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.adminUser.findMany({
        orderBy: [{ lastSignInAt: { sort: "desc", nulls: "last" } }, { email: "asc" }],
        skip,
        take,
      }),
      this.prisma.adminUser.count(),
    ]);
    return { rows, total };
  }
}
