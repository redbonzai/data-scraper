import { DynamicModule, Global, Module, type ModuleMetadata } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { AuditService } from "../audit/audit.service.js";
import type { Env } from "../config/env.schema.js";
import { ACCESS_POLICY, AccessPolicyPort } from "./access-policy.port.js";
import { AdminSessionGuard } from "./admin-session.guard.js";
import { AuthController, MeController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { GoogleOidcClient } from "./google-oidc.client.js";
import { CLOCK, SessionService } from "./session.service.js";

/**
 * Google sign-in, sessions and the global admin guard.
 * The access policy is supplied by the caller (AppModule passes the admin-access context), so core never
 * imports a domain: `AuthModule.register({ imports: [AdminAccessModule] })`.
 */
@Global()
@Module({})
export class AuthModule {
  static register(opts: { imports: ModuleMetadata["imports"] }): DynamicModule {
    return {
      module: AuthModule,
      imports: opts.imports ?? [],
      controllers: [AuthController, MeController],
      providers: [
        { provide: CLOCK, useValue: () => new Date() },
        SessionService,
        {
          provide: GoogleOidcClient,
          inject: [ConfigService],
          useFactory: (c: ConfigService<Env, true>) => new GoogleOidcClient(c),
        },
        {
          provide: AuthService,
          inject: [GoogleOidcClient, SessionService, AuditService, ACCESS_POLICY, ConfigService],
          useFactory: (
            g: GoogleOidcClient,
            s: SessionService,
            a: AuditService,
            p: AccessPolicyPort,
            c: ConfigService<Env, true>,
          ) => new AuthService(g, s, a, p, () => c.get("SESSION_SECRET", { infer: true })),
        },
        AdminSessionGuard,
        { provide: APP_GUARD, useExisting: AdminSessionGuard },
      ],
      exports: [SessionService],
    };
  }
}
