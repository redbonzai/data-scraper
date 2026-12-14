import { Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  Max,
  ValidateIf,
} from "class-validator";

export class CreateAccessRuleDto {
  @IsIn(["domain", "email"]) kind!: "domain" | "email";
  @IsString() @MaxLength(254) value!: string;
  @IsOptional() @IsBoolean() superAdmin?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class UpdateAccessRuleDto {
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() superAdmin?: boolean;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class ListAccessRulesQuery {
  @IsOptional() @Type(() => Boolean) @IsBoolean() active?: boolean;
  @IsOptional() @IsIn(["domain", "email"]) kind?: "domain" | "email";
}

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
