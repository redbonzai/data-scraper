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
import { JOB_ORIGINS, type JobOrigin } from "../domain/job-posting.js";

const FRESHNESS = ["fresh", "undated", "stale", "all"] as const;
/** A registrable domain as companies store it: lowercase labels, no scheme or path. */
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SLUG = /^[a-z0-9-]+$/;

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
  @IsOptional() @IsIn(JOB_ORIGINS) origin?: JobOrigin;
  @IsOptional() @Matches(DOMAIN) companyDomain?: string;
  @IsOptional() @IsIn(["open", "closed", "all"]) status?: "open" | "closed" | "all";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class FindHiringContactsBody {
  @IsString() @Matches(/^[a-z0-9-]+$/) projectSlug!: string;
}

export class CompanyJobsQuery {
  @IsString() @Matches(SLUG) projectSlug!: string;
  @IsString() @Matches(DOMAIN, { message: "domain must be a domain like example.com" }) domain!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class CompanyDomainQuery {
  @IsString() @Matches(DOMAIN, { message: "domain must be a domain like example.com" }) domain!: string;
}

export class ReadCompanyJobsBody {
  @IsString() @Matches(SLUG) projectSlug!: string;
  @IsString() @Matches(DOMAIN, { message: "domain must be a domain like example.com" }) domain!: string;
}

export class ReadProjectJobsBody {
  @IsString() @Matches(SLUG) projectSlug!: string;
}

export class FindApolloJobsBody {
  @IsString() @Matches(SLUG) projectSlug!: string;
  @IsString() @Matches(DOMAIN, { message: "domain must be a domain like example.com" }) domain!: string;
  /** The credits the admin was shown and agreed to; must equal the current estimate. */
  @IsInt() @Min(0) @Max(100) confirmCredits!: number;
}
