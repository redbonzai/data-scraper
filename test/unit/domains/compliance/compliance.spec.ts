import { decidePolicy, regionOf, type RegionSetting } from "@domains/compliance/domain/region-policy";
import { normaliseSuppression, SuppressionMatcher } from "@domains/compliance/domain/suppression";

const WJ: RegionSetting[] = [
  { code: "US", enabled: true, personalData: "full" },
  { code: "CA", enabled: true, personalData: "full" },
  { code: "MX", enabled: true, personalData: "full" },
  { code: "LATAM", enabled: true, personalData: "full" },
  { code: "EU", enabled: false, personalData: "generic_inboxes_only" },
  { code: "UK", enabled: false, personalData: "generic_inboxes_only" },
];

describe("regionOf", () => {
  it.each([
    ["us", "US"],
    ["CA", "CA"],
    ["MX", "MX"],
    ["GB", "UK"],
    ["DE", "EU"],
    ["NO", "EU"],
    ["BR", "LATAM"],
    ["AU", null],
    [null, null],
  ])("%s → %s", (c, r) => expect(regionOf(c)).toBe(r));
});

describe("decidePolicy", () => {
  const p = (
    country: string | null,
    extra: Partial<{ domain: string; hasNanpPhone: boolean }> = {},
    projects = [WJ],
  ) =>
    decidePolicy(
      { country, domain: extra.domain ?? "acme.com", hasNanpPhone: extra.hasNanpPhone ?? false },
      projects,
    );

  it("keeps people in enabled full regions", () =>
    expect(p("US")).toMatchObject({ region: "US", personalData: "full" }));
  it("keeps generic inboxes only in the EU and UK (Decision 0006)", () => {
    expect(p("DE")).toMatchObject({ region: "EU", personalData: "generic_inboxes_only" });
    expect(p("GB")).toMatchObject({ region: "UK", personalData: "generic_inboxes_only" });
  });
  it("is conservative for unknown or uncovered countries", () => {
    expect(p(null)).toMatchObject({
      region: null,
      personalData: "generic_inboxes_only",
      reason: "Country unknown",
    });
    expect(p("AU")).toMatchObject({ region: null, personalData: "generic_inboxes_only" });
    expect(p(null, { hasNanpPhone: true, domain: "acme.de" })).toMatchObject({
      personalData: "generic_inboxes_only",
    });
  });
  it("assumes the US for a +1 number on a generic domain", () =>
    expect(p(null, { hasNanpPhone: true })).toMatchObject({
      region: "US",
      personalData: "full",
      reason: expect.stringContaining("assumed"),
    }));
  it("takes the strictest project", () => {
    const strict: RegionSetting[] = [{ code: "US", enabled: true, personalData: "generic_inboxes_only" }];
    expect(p("US", {}, [WJ, strict]).personalData).toBe("generic_inboxes_only");
    expect(p("US", {}, [[{ code: "US", enabled: false, personalData: "full" }]]).reason).toBe(
      "US is disabled",
    );
    expect(p("CA", {}, [[{ code: "US", enabled: true, personalData: "full" }]]).reason).toBe(
      "CA is not configured",
    );
    expect(p("US", {}, []).reason).toBe("No project settings");
  });
});

describe("suppressions", () => {
  it("normalises values and rejects junk", () => {
    expect(normaliseSuppression("email", " Jane@Acme.com ")).toBe("jane@acme.com");
    expect(normaliseSuppression("email", "nope")).toBeNull();
    expect(normaliseSuppression("phone", "(312) 555-0144")).toBe("+13125550144");
    expect(normaliseSuppression("phone", "12")).toBeNull();
    expect(normaliseSuppression("domain", "https://www.Acme.co.uk/contact")).toBe("acme.co.uk");
    expect(normaliseSuppression("domain", "localhost")).toBeNull();
  });

  it("matches exact emails and phones, and every email at a suppressed domain", () => {
    const m = new SuppressionMatcher([
      { kind: "email", value: "a@x.com" },
      { kind: "phone", value: "+13125550144" },
      { kind: "domain", value: "blocked.com" },
    ]);
    expect(m.matches("email", "a@x.com")).toBe(true);
    expect(m.matches("email", "b@x.com")).toBe(false);
    expect(m.matches("email", "hr@mail.blocked.com")).toBe(true);
    expect(m.matches("phone", "+13125550144")).toBe(true);
    expect(m.matches("website", "https://blocked.com")).toBe(false);
    expect(m.domainSuppressed("www.blocked.com")).toBe(true);
    expect(m.domainSuppressed(null)).toBe(false);
  });
});
