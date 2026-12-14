import { getDomain } from "tldts";
import { ValidationError } from "./error/app-error.js";

/** Nominal typing for IDs and value objects. */
export type Brand<T, B extends string> = T & { readonly __brand: B };

export type ProjectId = Brand<string, "ProjectId">;
export type CompanyId = Brand<string, "CompanyId">;
export type ContactId = Brand<string, "ContactId">;
export type CardId = Brand<string, "CardId">;
export type AdminUserId = Brand<string, "AdminUserId">;

// ── Pagination ──────────────────────────────────────────────────────────────
export const MAX_PAGE_SIZE = 100;

export interface PaginationParams {
  readonly page: number;
  readonly pageSize: number;
}
export interface PaginationMeta {
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
}
export interface PaginatedResult<T> {
  readonly data: T[];
  readonly meta: PaginationMeta;
}

export function toPagination(
  page?: number,
  pageSize?: number,
): PaginationParams & { skip: number; take: number } {
  const p = Number.isInteger(page) && (page as number) > 0 ? (page as number) : 1;
  const raw = Number.isInteger(pageSize) && (pageSize as number) > 0 ? (pageSize as number) : 20;
  const size = Math.min(raw, MAX_PAGE_SIZE);
  return { page: p, pageSize: size, skip: (p - 1) * size, take: size };
}

export function paginate<T>(data: T[], total: number, params: PaginationParams): PaginatedResult<T> {
  return {
    data,
    meta: {
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil(total / params.pageSize)),
    },
  };
}

// ── Value objects ───────────────────────────────────────────────────────────
export type NormalizedEmail = Brand<string, "NormalizedEmail">;
export type RegistrableDomain = Brand<string, "RegistrableDomain">;
export type ConfidenceScore = Brand<number, "ConfidenceScore">;
export type CountryCode = Brand<string, "CountryCode">;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function toNormalizedEmail(raw: string): NormalizedEmail {
  const value = raw.trim().toLowerCase();
  if (value.length > 254 || !EMAIL_RE.test(value))
    throw new ValidationError("Invalid email address", { value: raw });
  return value as NormalizedEmail;
}

export function isNormalizedEmail(raw: string): boolean {
  try {
    toNormalizedEmail(raw);
    return true;
  } catch {
    return false;
  }
}

/** "https://jobs.Acme.co.uk/path" → "acme.co.uk" (public-suffix aware). */
export function toRegistrableDomain(raw: string): RegistrableDomain {
  const input = raw.trim().toLowerCase();
  const domain = getDomain(input.includes("://") ? input : `http://${input}`);
  if (!domain) throw new ValidationError("Invalid domain", { value: raw });
  return domain as RegistrableDomain;
}

export function toConfidence(n: number): ConfidenceScore {
  if (!Number.isFinite(n) || n < 0 || n > 1)
    throw new ValidationError("Confidence must be between 0 and 1", { value: n });
  return n as ConfidenceScore;
}

export function toCountryCode(raw: string): CountryCode {
  const value = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(value))
    throw new ValidationError("Country must be an ISO 3166-1 alpha-2 code", { value: raw });
  return value as CountryCode;
}

/** Parses a comma-separated env list of emails, dropping blanks; throws on an invalid address. */
export function parseEmailList(raw: string | undefined): NormalizedEmail[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(toNormalizedEmail),
    ),
  ];
}
