import { VersioningType } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { createValidationPipe } from "./core/validation/validation-pipe.js";

/** HTTP setup shared by main.ts and the E2E tests. */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  app.set("trust proxy", 1); // Railway / Vercel rewrite in front of the API
  app.disable("x-powered-by");
  // Security headers on every response, including the public unsubscribe page and when the Railway domain is
  // called directly (the Vercel rewrite adds its own). The API serves JSON and a few plain HTML pages with inline
  // styles only: no scripts, no frames, forms post to the same origin.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          "default-src": ["'none'"],
          "style-src": ["'unsafe-inline'"],
          "img-src": ["'self'"],
          "form-action": ["'self'"],
          "frame-ancestors": ["'none'"],
          "base-uri": ["'none'"],
        },
      },
      strictTransportSecurity:
        process.env.NODE_ENV === "production" ? { maxAge: 63_072_000, includeSubDomains: true } : false,
      referrerPolicy: { policy: "no-referrer" },
      xFrameOptions: { action: "deny" },
    }),
  );
  app.use(cookieParser());
  app.setGlobalPrefix("api");
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.useGlobalPipes(createValidationPipe());
  const origins =
    process.env.CORS_ORIGINS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  if (origins.length) app.enableCors({ origin: origins, credentials: true });
  app.enableShutdownHooks();
  return app;
}
