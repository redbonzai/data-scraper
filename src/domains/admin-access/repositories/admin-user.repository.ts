import type { AdminUser } from "../domain/admin-user.js";

export abstract class AdminUserRepository {
  abstract upsertSignIn(p: {
    email: string;
    googleSub: string;
    name: string | null;
    pictureUrl: string | null;
    at: Date;
  }): Promise<AdminUser>;
  abstract findById(id: string): Promise<AdminUser | null>;
  abstract list(skip: number, take: number): Promise<{ rows: AdminUser[]; total: number }>;
}
