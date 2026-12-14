import { SuppressionMatcher, type PolicyDecision } from "@domains/compliance";
import type { SiteFinding } from "@domains/extraction";
import {
  buildCompanyDraft,
  hasNanpPhone,
  inferCountry,
  splitNameTitle,
} from "@domains/leads/domain/company-draft";

const src = [{ pageId: "p1", url: "https://acme.com/contact", pageType: "contact" }];
const f = (
  kind: SiteFinding["kind"],
  value: string,
  data?: Record<string, unknown>,
  confidence = 0.9,
): SiteFinding => ({
  kind,
  value,
  data,
  confidence,
  evidence: `ev ${value}`,
  method: "text",
  sources: src,
});
const FULL: PolicyDecision = { region: "US", personalData: "full", reason: "" };
const GENERIC: PolicyDecision = { region: "EU", personalData: "generic_inboxes_only", reason: "" };
const none = new SuppressionMatcher([]);
const now = new Date("2026-12-14T12:00:00Z");

const findings: SiteFinding[] = [
  f("company_name", "Acme Logistics"),
  f("description", "3PL in Texas"),
  f("email", "hr@acme.com", { role: "hiring", generic: true }),
  f("email", "jane.smith@acme.com", { role: null, generic: false, personName: "Jane Smith" }),
  f("email", "weak@other.com", { generic: false }, 0.4),
  f("phone", "+17135550142", { role: null, fax: false }),
  f("phone", "+17135550143", { role: "fax", fax: true }),
  f("social", "https://linkedin.com/company/acme", { network: "linkedin" }),
  f(
    "person",
    "https://linkedin.com/in/john-doe",
    { name: "John Doe, CEO", title: null, email: null, phone: null },
    0.5,
  ),
  f(
    "person",
    "Bob Lee",
    { name: "Bob Lee", title: "Ops Manager", email: "bob@acme.com", phone: "+17135550150" },
    0.85,
  ),
  f(
    "person",
    "https://linkedin.com/in/x",
    { name: "click here", title: null, email: null, phone: null },
    0.5,
  ),
  f(
    "address",
    "k1",
    { line1: "1 Main St", line2: null, city: "Houston", region: "TX", postalCode: "77011", country: "US" },
    0.95,
  ),
  f(
    "address",
    "k2",
    { line1: "2 Side St", line2: null, city: "Dallas", region: "TX", postalCode: "75201", country: null },
    0.8,
  ),
  f("job_title", "Forklift Operator", undefined, 0.6),
  f("segment_hint", "staffing_agency", undefined, 0.8),
];

describe("buildCompanyDraft", () => {
  it("builds the full company, people and points under a full policy", () => {
    const d = buildCompanyDraft({
      domain: "acme.com",
      findings,
      policy: FULL,
      country: "US",
      suppressions: none,
      enterprise: false,
      now,
    });
    expect(d).toMatchObject({
      name: "Acme Logistics",
      description: "3PL in Texas",
      segment: "staffing_agency",
      city: "Houston",
      region: "US",
      personalData: "full",
    });
    expect(d.contactPoints.map((p) => `${p.type}:${p.value}`).sort()).toEqual(
      [
        "email:bob@acme.com",
        "email:hr@acme.com",
        "email:jane.smith@acme.com",
        "linkedin:https://linkedin.com/company/acme",
        "phone:+17135550142",
        "phone:+17135550143",
        "phone:+17135550150",
        "website:https://acme.com",
      ].sort(),
    );
    expect(d.contactPoints.find((p) => p.value === "+17135550143")?.role).toBe("fax");
    expect(d.contactPoints.find((p) => p.value === "jane.smith@acme.com")?.contactName).toBe("Jane Smith");
    expect(d.contacts.map((c) => [c.name, c.title, c.linkedinUrl])).toEqual([
      ["Jane Smith", null, null],
      ["John Doe", "CEO", "https://linkedin.com/in/john-doe"],
      ["Bob Lee", "Ops Manager", null],
    ]);
    expect(d.locations.map((l) => [l.city, l.country, l.isHq])).toEqual([
      ["Houston", "US", true],
      ["Dallas", "US", false],
    ]);
    expect(d.hiringSignals).toEqual([
      { roleTitle: "Forklift Operator", pageId: "p1", url: "https://acme.com/contact" },
    ]);
    expect(d.contactPoints[1].provenance[0]).toMatchObject({
      pageId: "p1",
      source: "scrape",
      evidence: "ev hr@acme.com",
      observedAt: now.toISOString(),
    });
  });

  it("keeps only generic inboxes and no people under generic_inboxes_only", () => {
    const d = buildCompanyDraft({
      domain: "acme.de",
      findings,
      policy: GENERIC,
      country: "DE",
      suppressions: none,
      enterprise: true,
      now,
    });
    expect(d.contacts).toEqual([]);
    expect(d.contactPoints.filter((p) => p.type === "email").map((p) => p.value)).toEqual(["hr@acme.com"]);
    expect(d.contactPoints.every((p) => p.contactName === null)).toBe(true);
    expect(d.segment).toBe("enterprise");
  });

  it("flags suppressed points and whole suppressed domains", () => {
    const m = new SuppressionMatcher([{ kind: "email", value: "hr@acme.com" }]);
    const d = buildCompanyDraft({
      domain: "acme.com",
      findings,
      policy: FULL,
      country: "US",
      suppressions: m,
      enterprise: false,
      now,
    });
    expect(d.contactPoints.filter((p) => p.suppressed).map((p) => p.value)).toEqual(["hr@acme.com"]);
    const all = buildCompanyDraft({
      domain: "acme.com",
      findings,
      policy: FULL,
      country: "US",
      suppressions: new SuppressionMatcher([{ kind: "domain", value: "acme.com" }]),
      enterprise: false,
      now,
    });
    expect(all.contactPoints.every((p) => p.suppressed) && all.contacts.every((c) => c.suppressed)).toBe(
      true,
    );
  });

  it("falls back to the domain for the name and merges duplicate points", () => {
    const d = buildCompanyDraft({
      domain: "bare.com",
      findings: [
        f("phone", "+13125550100", { role: null }, 0.8),
        f("phone", "+13125550100", { role: "sales" }, 0.95),
      ],
      policy: FULL,
      country: null,
      suppressions: none,
      enterprise: false,
      now,
    });
    expect(d).toMatchObject({
      name: "bare.com",
      description: null,
      segment: "unknown",
      city: null,
      locations: [],
    });
    expect(d.contactPoints.find((p) => p.type === "phone")).toMatchObject({
      confidence: 0.95,
      role: "sales",
    });
  });
});

describe("helpers", () => {
  it("infers country from addresses, then phones, then the ccTLD", () => {
    expect(inferCountry(findings, "acme.com")).toBe("US");
    expect(
      inferCountry([f("phone", "+441214960000"), f("phone", "+17135550143", { fax: true })], "acme.com"),
    ).toBe("GB");
    expect(inferCountry([], "acme.co.uk")).toBe("GB");
    expect(inferCountry([], "acme.com")).toBeNull();
  });
  it("detects +1 numbers", () => {
    expect(hasNanpPhone(findings)).toBe(true);
    expect(hasNanpPhone([f("phone", "+441214960000")])).toBe(false);
  });
  it.each([
    ["John Keystone, CEO", "John Keystone", "CEO"],
    ["Maria Gonzalez - Branch Manager", "Maria Gonzalez", "Branch Manager"],
    ["Bob Lee", "Bob Lee", null],
  ])("splits %s", (raw, name, title) => expect(splitNameTitle(raw)).toEqual({ name, title }));
});
