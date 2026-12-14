import { ValidationPipe } from "@nestjs/common";

/** Global DTO validation: strips and rejects unknown fields, transforms query strings to typed values. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });
}
