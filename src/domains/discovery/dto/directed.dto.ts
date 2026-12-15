import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";

const KINDS = ["employer", "job_board"] as const;
const TERMS = ["unreviewed", "restricted", "allowed"] as const;

/** PATCH body: every field optional. */
export class UpdateTargetSourceDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  @IsOptional() @IsString() @MaxLength(500) url?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) companyName?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(253) companyDomain?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) countries?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  locations?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  keywords?: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) schedule?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** POST body: name and url required. */
export class CreateTargetSourceDto extends UpdateTargetSourceDto {
  @IsString() @MaxLength(120) declare name: string;
  @IsString() @MaxLength(500) declare url: string;
}

export class SourceTermsDto {
  @IsIn(TERMS) status!: (typeof TERMS)[number];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class ListDirectedRunsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() projectSlug?: string;
  @IsOptional() @IsUUID() sourceId?: string;
}
