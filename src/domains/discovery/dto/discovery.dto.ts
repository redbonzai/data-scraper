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

const DECISIONS = ["accepted", "below_threshold", "excluded", "listing", "duplicate"] as const;
const RUN_STATUSES = ["queued", "running", "completed", "stopped_budget", "failed"] as const;

/** PATCH body: every field optional. */
export class UpdateSearchProfileDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  queries?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  locations?: string[];
  /** Name of a list in config/locations; replaces `locations`. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) locationList?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) segments?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) excludeDomains?: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() provider?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) schedule?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxResultsPerQuery?: number;
  @IsOptional() @IsInt() @Min(0) @Max(90) freshnessDays?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** POST body: name and queries required. */
export class CreateSearchProfileDto extends UpdateSearchProfileDto {
  @IsString() @MaxLength(120) declare name: string;
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  declare queries: string[];
}

export class ListSearchRunsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() projectSlug?: string;
  @IsOptional() @IsUUID() profileId?: string;
  @IsOptional() @IsIn(RUN_STATUSES) status?: (typeof RUN_STATUSES)[number];
}

export class ListSearchHitsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsIn(DECISIONS) decision?: (typeof DECISIONS)[number];
}
