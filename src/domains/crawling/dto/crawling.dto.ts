import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

export class ListSitesQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() @MaxLength(253) q?: string;
  @IsOptional() @IsIn(["pending", "crawling", "done", "blocked", "error"]) status?:
    "pending" | "crawling" | "done" | "blocked" | "error";
  @IsOptional() @IsIn(["allowed", "partially_disallowed", "disallowed", "unknown"]) robotsDecision?:
    "allowed" | "partially_disallowed" | "disallowed" | "unknown";
  @IsOptional() @IsString() projectSlug?: string;
}

export class PagesQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
