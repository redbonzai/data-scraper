import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

const SLUG = /^[a-z0-9-]+$/;
const https = { protocols: ["https"], require_protocol: true };

export class CreateCampaignBody {
  @IsString() @Matches(SLUG) projectSlug!: string;
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsEmail() senderEmail!: string;
  @IsString() @MinLength(1) @MaxLength(200) subjectTemplate!: string;
  @IsString() @MinLength(1) @MaxLength(5000) bodyTemplate!: string;
  @IsString() @MaxLength(3000) salesCopy!: string;
  @IsUrl(https) @MaxLength(500) mediaKitUrl!: string;
  @IsOptional() @IsInt() @Min(1) @Max(200) dailyCap?: number;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  sendDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(23) sendStartHour?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24) sendEndHour?: number;
}

export class UpdateCampaignBody {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsEmail() senderEmail?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) subjectTemplate?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(5000) bodyTemplate?: string;
  @IsOptional() @IsString() @MaxLength(3000) salesCopy?: string;
  @IsOptional() @IsUrl(https) @MaxLength(500) mediaKitUrl?: string;
  @IsOptional() @IsInt() @Min(1) @Max(200) dailyCap?: number;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  sendDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(23) sendStartHour?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24) sendEndHour?: number;
}

export class ListCampaignsQuery {
  @IsOptional() @IsString() @Matches(SLUG) projectSlug?: string;
}

export class EndAbTestBody {
  @IsIn(["A", "B"]) winner!: "A" | "B";
}

export class ListDraftsQuery {
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsIn(["pending", "approved", "rejected", "sent", "cancelled"]) status?:
    "pending" | "approved" | "rejected" | "sent" | "cancelled";
  @IsOptional() @IsIn(["A", "B"]) variant?: "A" | "B";
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class EditDraftBody {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) subject?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(8000) body?: string;
}

export class ReviewDraftsBody {
  @IsIn(["approve", "reject"]) decision!: "approve" | "reject";
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID("all", { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

const OUTCOMES = ["spoke", "left_message", "not_interested", "do_not_call"] as const;

export class ListCallsQuery {
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsIn([...OUTCOMES, "open"]) outcome?: (typeof OUTCOMES)[number] | "open";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class RecordCallBody {
  @IsOptional() @IsIn([...OUTCOMES]) outcome?: (typeof OUTCOMES)[number] | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}

export class ConnectMailboxQuery {
  @IsEmail() @MaxLength(254) email!: string;
}

export class SetModeBody {
  @IsIn(["approval", "automatic"]) mode!: "approval" | "automatic";
}
