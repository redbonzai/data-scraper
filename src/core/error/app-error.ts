/** Typed application errors. The GlobalExceptionFilter maps them to `{ error: { code, message, details? } }`. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    super(
      "NOT_FOUND",
      id ? `${resource} not found: ${id}` : `${resource} not found`,
      404,
      id ? { resource, id } : { resource },
    );
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("CONFLICT", message, 409, details);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("VALIDATION_FAILED", message, 422, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Sign in required") {
    super("UNAUTHORIZED", message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Not allowed") {
    super("FORBIDDEN", message, 403);
  }
}

/** Invalid or missing configuration. Fatal at startup; rejected at runtime reload. */
export class ConfigError extends AppError {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super("CONFIG_INVALID", message, 500, issues.length ? { issues } : undefined);
  }
}
