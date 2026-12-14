import { VersioningType } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { createValidationPipe } from "./core/validation/validation-pipe.js";

/** HTTP setup shared by main.ts and the E2E tests. */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  app.set("trust proxy", 1); // Railway / Vercel rewrite in front of the API
  app.disable("x-powered-by");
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
