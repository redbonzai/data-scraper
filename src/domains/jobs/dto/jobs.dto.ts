import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

const FRESHNESS = ["fresh", "undated", "stale", "all"] as const;

export class ListJobPostingsQuery {
  @IsString() @Matches(/^[a-z0-9-]+$/) projectSlug!: string;
  @IsOptional() @IsIn(FRESHNESS) freshness?: (typeof FRESHNESS)[number];
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsString() @MaxLength(120) company?: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string;
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional()
  // Reads the raw string: implicit conversion would already have turned "false" into true.
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) =>
    obj[key] === "true" || obj[key] === true
      ? true
      : obj[key] === "false" || obj[key] === false
        ? false
        : obj[key],
  )
  @IsBoolean()
  hasContact?: boolean;
  @IsOptional() @IsIn(["found", "none", "pending"]) hiringContact?: "found" | "none" | "pending";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class FindHiringContactsBody {
  @IsString() @Matches(/^[a-z0-9-]+$/) projectSlug!: string;
}
