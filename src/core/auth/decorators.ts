import { createParamDecorator, ExecutionContext, SetMetadata } from "@nestjs/common";
import { UnauthorizedError } from "../error/app-error.js";
import type { AuthedRequest, CurrentAdminUser } from "./auth.types.js";

export const SUPER_ADMIN = "superAdmin";

/** Route requires a super admin (manages access rules, reloads config, reads the audit log). */
export const SuperAdmin = (): MethodDecorator & ClassDecorator => SetMetadata(SUPER_ADMIN, true);

/** Injects the signed-in admin. Only valid on routes protected by AdminSessionGuard. */
export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): CurrentAdminUser => {
  const admin = ctx.switchToHttp().getRequest<AuthedRequest>().admin;
  if (!admin) throw new UnauthorizedError();
  return admin;
});
