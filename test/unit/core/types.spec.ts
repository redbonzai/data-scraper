import { ValidationError } from "@core/error";
import {
  isNormalizedEmail,
  paginate,
  parseEmailList,
  toConfidence,
  toCountryCode,
  toNormalizedEmail,
  toPagination,
  toRegistrableDomain,
} from "@core/types";

describe("pagination", () => {
  it("defaults, clamps and computes skip/take", () => {
    expect(toPagination()).toEqual({ page: 1, pageSize: 20, skip: 0, take: 20 });
    expect(toPagination(3, 10)).toEqual({ page: 3, pageSize: 10, skip: 20, take: 10 });
    expect(toPagination(0, 1000)).toEqual({ page: 1, pageSize: 100, skip: 0, take: 100 });
    expect(toPagination(1.5, -2)).toEqual({ page: 1, pageSize: 20, skip: 0, take: 20 });
  });

  it("builds a page with total pages (at least 1)", () => {
    expect(paginate([1, 2], 41, { page: 1, pageSize: 20 }).meta).toEqual({
      total: 41,
      page: 1,
      pageSize: 20,
      totalPages: 3,
    });
    expect(paginate([], 0, { page: 1, pageSize: 20 }).meta.totalPages).toBe(1);
  });
});

describe("value objects", () => {
  it("normalizes emails", () => {
    expect(toNormalizedEmail("  Jo@Example.COM ")).toBe("jo@example.com");
    expect(() => toNormalizedEmail("not-an-email")).toThrow(ValidationError);
    expect(() => toNormalizedEmail(`${"a".repeat(250)}@x.com`)).toThrow(ValidationError);
    expect(isNormalizedEmail("a@b.co")).toBe(true);
    expect(isNormalizedEmail("nope")).toBe(false);
  });

  it("extracts registrable domains", () => {
    expect(toRegistrableDomain("https://jobs.Acme.co.uk/careers")).toBe("acme.co.uk");
    expect(toRegistrableDomain("www.warehousejobs.com")).toBe("warehousejobs.com");
    expect(() => toRegistrableDomain("localhost")).toThrow(ValidationError);
  });

  it("validates confidence and country codes", () => {
    expect(toConfidence(0.5)).toBe(0.5);
    expect(() => toConfidence(1.2)).toThrow(ValidationError);
    expect(() => toConfidence(Number.NaN)).toThrow(ValidationError);
    expect(toCountryCode(" us ")).toBe("US");
    expect(() => toCountryCode("USA")).toThrow(ValidationError);
  });

  it("parses comma-separated email lists, deduped", () => {
    expect(parseEmailList(undefined)).toEqual([]);
    expect(parseEmailList(" A@x.com, ,a@x.com,b@y.org ")).toEqual(["a@x.com", "b@y.org"]);
    expect(() => parseEmailList("a@x.com,bad")).toThrow(ValidationError);
  });
});
