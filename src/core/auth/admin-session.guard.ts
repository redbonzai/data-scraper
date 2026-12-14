import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ForbiddenError, UnauthorizedError } from "../error/app-error.js";
import { IS_PUBLIC } from "./public.decorator.js";
import { ACCESS_POLICY, AccessPolicyPort } from "./access-policy.port.js";
import { CSRF_HEADER, CSRF_VALUE, SESSION_COOKIE, type AuthedRequest } from "./auth.types.js";
import { SUPER_ADMIN } from "./decorators.js";
import { SessionService } from "./session.service.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global guard: every route needs a live admin session unless marked @Public().
 * Access rules are re-evaluated on every request, so removing a rule takes effect immediately.
 * State-changing requests must carry `X-Requested-With: lead-engine` (CSRF defense alongside SameSite=Lax).
 */
@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(ACCESS_POLICY) private readonly policy: AccessPolicyPort,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== "http") return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const session = await this.sessions.resolve(cookies?.[SESSION_COOKIE]);
    if (!session) throw new UnauthorizedError();

    const decision = await this.policy.evaluate(session.email);
    if (!decision.allowed) {
      await this.sessions.revoke(session.id);
      throw new UnauthorizedError("Access has been removed for this account");
    }
    if (!SAFE_METHODS.has(req.method) && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      throw new ForbiddenError("Missing X-Requested-With header");
    }
    if (this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN, targets) && !decision.superAdmin) {
      throw new ForbiddenError("Super admin required");
    }
    req.admin = {
      id: session.adminUserId,
      email: session.email,
      superAdmin: decision.superAdmin,
      sessionId: session.id,
      sessionExpiresAt: session.expiresAt,
    };
    return true;
  }
}
