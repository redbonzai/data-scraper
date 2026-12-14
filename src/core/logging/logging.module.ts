import { Global, Module, RequestMethod } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Env } from "../config/env.schema.js";

/** Structured JSON logs (pino). Cookies and authorization headers are always redacted. */
@Global()
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        forRoutes: [{ path: "{*path}", method: RequestMethod.ALL }],
        pinoHttp: {
          level: config.get("LOG_LEVEL", { infer: true }),
          genReqId: (req: IncomingMessage) =>
            (req.headers["x-request-id"] as string | undefined) ?? randomUUID(),
          redact: ["req.headers.cookie", "req.headers.authorization", 'res.headers["set-cookie"]'],
          autoLogging: { ignore: (req: IncomingMessage) => req.url === "/api/health" },
          ...(config.get("NODE_ENV", { infer: true }) === "development" && hasPrettyPrinter()
            ? { transport: { target: "pino-pretty", options: { singleLine: true } } }
            : {}),
        },
      }),
    }),
  ],
})
export class LoggingModule {}

/** pino-pretty is a dev dependency; production images log JSON even when NODE_ENV=development. */
function hasPrettyPrinter(): boolean {
  try {
    require.resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
}
