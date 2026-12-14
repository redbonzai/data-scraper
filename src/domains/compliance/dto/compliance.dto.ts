import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

const KINDS = ["email", "phone", "domain"] as const;

export class CreateSuppressionDto {
  @IsIn(KINDS) kind!: (typeof KINDS)[number];
  @IsString() @MinLength(3) @MaxLength(320) value!: string;
  @IsString() @MinLength(1) @MaxLength(300) reason!: string;
}

export class ListSuppressionsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  @IsOptional() @IsString() @MaxLength(320) q?: string;
}
