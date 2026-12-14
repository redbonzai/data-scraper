import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { AppError } from "./app-error.js";

export interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

const HTTP_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "VALIDATION_FAILED",
  429: "RATE_LIMITED",
};

/** Maps every error to the contract's Error schema. Never leaks stack traces or internals. */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = toErrorResponse(exception);
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(status).json(body);
  }
}

export function toErrorResponse(exception: unknown): { status: number; body: ErrorBody } {
  if (exception instanceof AppError) {
    const status = exception.status;
    const message = status >= 500 ? "Internal error" : exception.message;
    const details = status >= 500 ? undefined : exception.details;
    return { status, body: { error: { code: exception.code, message, ...(details ? { details } : {}) } } };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const raw =
      typeof response === "object" && response !== null
        ? (response as { message?: unknown }).message
        : response;
    const messages = Array.isArray(raw)
      ? raw.map(String)
      : [typeof raw === "string" ? raw : exception.message];
    const code = HTTP_CODES[status] ?? (status >= 500 ? "INTERNAL" : "HTTP_ERROR");
    if (status === (HttpStatus.BAD_REQUEST as number) && Array.isArray(raw)) {
      return {
        status: 422,
        body: {
          error: { code: "VALIDATION_FAILED", message: messages.join("; "), details: { issues: messages } },
        },
      };
    }
    return {
      status,
      body: { error: { code, message: status >= 500 ? "Internal error" : messages.join("; ") } },
    };
  }
  return { status: 500, body: { error: { code: "INTERNAL", message: "Internal error" } } };
}
