import { BadRequestException, ForbiddenException, HttpException } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";
import {
  AppError,
  ConfigError,
  ConflictError,
  ForbiddenError,
  GlobalExceptionFilter,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  toErrorResponse,
} from "@core/error";

describe("toErrorResponse", () => {
  it("maps typed app errors with their code, status and details", () => {
    expect(toErrorResponse(new NotFoundError("Company", "c1"))).toEqual({
      status: 404,
      body: {
        error: {
          code: "NOT_FOUND",
          message: "Company not found: c1",
          details: { resource: "Company", id: "c1" },
        },
      },
    });
    expect(toErrorResponse(new NotFoundError("Company")).body.error.message).toBe("Company not found");
    expect(toErrorResponse(new ConflictError("dup", { id: "x" })).status).toBe(409);
    expect(toErrorResponse(new ValidationError("bad")).body.error.code).toBe("VALIDATION_FAILED");
    expect(toErrorResponse(new UnauthorizedError()).body.error.message).toBe("Sign in required");
    expect(toErrorResponse(new ForbiddenError()).status).toBe(403);
  });

  it("hides internals of 5xx app errors", () => {
    const res = toErrorResponse(new ConfigError("providers.yaml broken", ["a: bad"]));
    expect(res).toEqual({
      status: 500,
      body: { error: { code: "CONFIG_INVALID", message: "Internal error" } },
    });
  });

  it("maps class-validator failures to 422 with issues", () => {
    const res = toErrorResponse(new BadRequestException(["value must be a domain", "kind must be one of"]));
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual({
      code: "VALIDATION_FAILED",
      message: "value must be a domain; kind must be one of",
      details: { issues: ["value must be a domain", "kind must be one of"] },
    });
  });

  it("maps plain HttpExceptions by status", () => {
    expect(toErrorResponse(new ForbiddenException("nope")).body.error).toEqual({
      code: "FORBIDDEN",
      message: "nope",
    });
    expect(toErrorResponse(new HttpException("teapot", 418)).body.error.code).toBe("HTTP_ERROR");
    expect(toErrorResponse(new HttpException("boom", 502)).body.error).toEqual({
      code: "INTERNAL",
      message: "Internal error",
    });
    expect(toErrorResponse(new HttpException({ other: 1 }, 400)).body.error.message).toBe("Http Exception");
  });

  it("maps unknown throwables to a generic 500", () => {
    expect(toErrorResponse("weird")).toEqual({
      status: 500,
      body: { error: { code: "INTERNAL", message: "Internal error" } },
    });
    expect(new AppError("X", "m", 400).name).toBe("AppError");
  });
});

describe("GlobalExceptionFilter", () => {
  function host() {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const h = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
    return { h, status, json };
  }

  it("writes the mapped status and body", () => {
    const { h, status, json } = host();
    new GlobalExceptionFilter().catch(new NotFoundError("Card"), h);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({
      error: { code: "NOT_FOUND", message: "Card not found", details: { resource: "Card" } },
    });
  });

  it("logs 5xx errors", () => {
    const { h, status } = host();
    const filter = new GlobalExceptionFilter();
    const spy = jest
      .spyOn((filter as unknown as { logger: { error: () => void } }).logger, "error")
      .mockImplementation(() => undefined);
    filter.catch(new Error("db down"), h);
    filter.catch("text", h);
    expect(status).toHaveBeenCalledWith(500);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
