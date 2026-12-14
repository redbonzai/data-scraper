import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from "class-validator";

/** Query flags: reads the raw string, because implicit conversion would turn "false" into true. */
const bool = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
  const raw = obj[key];
  return raw === "true" || raw === true ? true : raw === "false" || raw === false ? false : raw;
};

class PageParams {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class CompanyContactsQuery extends PageParams {}

export class ListCompaniesQuery extends PageParams {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() @MaxLength(60) projectSlug?: string;
  @IsOptional() @IsIn(["smb_employer", "staffing_agency", "enterprise", "unknown"]) segment?:
    "smb_employer" | "staffing_agency" | "enterprise" | "unknown";
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @IsString() @MaxLength(10) region?: string;
  @IsOptional() @Transform(bool) @IsBoolean() hasEmail?: boolean;
  @IsOptional() @Transform(bool) @IsBoolean() hasPhone?: boolean;
  @IsOptional() @Transform(bool) @IsBoolean() hiring?: boolean;
  @IsOptional() @IsIn(["name", "firstFoundAt", "-firstFoundAt"]) sort?:
    "name" | "firstFoundAt" | "-firstFoundAt";
}

export class ListContactsQuery extends PageParams {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @Transform(bool) @IsBoolean() hasEmail?: boolean;
  @IsOptional() @Transform(bool) @IsBoolean() suppressed?: boolean;
}
