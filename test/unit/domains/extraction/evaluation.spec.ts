import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressValue, Finding, PageContext } from "@domains/extraction/domain/finding";
import { defaultCountryFor, extractRules } from "@domains/extraction/domain/extract-rules";

/**
 * Evaluation set for rule extraction: real-world page shapes and traps (share links, image@2x names, Sentry DSNs,
 * order numbers, dates, fax lines, agency footers). Each page has an expected.json. Emails and phones must be
 * 100% precise and fully recalled; other fields are checked where the fixture states them.
 */
const DIR = join(__dirname, "../../../fixtures/extraction");
const pages = readdirSync(DIR)
  .filter((f) => f.endsWith(".html"))
  .map((f) => {
    const expected = JSON.parse(
      readFileSync(join(DIR, f.replace(".html", ".expected.json")), "utf8"),
    ) as Expected;
    return { name: f, html: readFileSync(join(DIR, f), "utf8"), expected };
  });

interface Expected {
  context: Omit<PageContext, "defaultCountry">;
  emails: string[];
  phones: string[];
  socials: string[];
  faxes?: string[];
  lowConfidenceEmails?: string[];
  emailRoles?: Record<string, string>;
  personNames?: Record<string, string>;
  people?: string[];
  addresses?: Partial<AddressValue>[];
  jobTitles?: string[];
  segment?: string;
  companyName?: string;
}

const values = (fs: Finding[], kind: Finding["kind"]) =>
  fs
    .filter((f) => f.kind === kind)
    .map((f) => f.value)
    .sort();
const totals = { tp: 0, fp: 0, fn: 0 };

describe.each(pages)("$name", ({ html, expected }) => {
  const findings = extractRules(html, {
    ...expected.context,
    defaultCountry: defaultCountryFor(expected.context.siteDomain),
  });

  it("finds exactly the expected emails and phones", () => {
    for (const kind of ["email", "phone"] as const) {
      const got = values(findings, kind);
      const want = [...(kind === "email" ? expected.emails : expected.phones)].sort();
      totals.tp += got.filter((g) => want.includes(g)).length;
      totals.fp += got.filter((g) => !want.includes(g)).length;
      totals.fn += want.filter((w) => !got.includes(w)).length;
      expect(got).toEqual(want);
    }
  });

  it("finds exactly the expected company social profiles", () => {
    expect(values(findings, "social")).toEqual([...expected.socials].sort());
  });

  it("labels roles, faxes, names and confidence", () => {
    const byValue = (v: string) => findings.find((f) => f.value === v)!;
    for (const [email, role] of Object.entries(expected.emailRoles ?? {}))
      expect((byValue(email).data as Record<string, unknown>).role).toBe(role);
    for (const [email, name] of Object.entries(expected.personNames ?? {}))
      expect((byValue(email).data as Record<string, unknown>).personName).toBe(name);
    for (const fax of expected.faxes ?? [])
      expect((byValue(fax).data as Record<string, unknown>).fax).toBe(true);
    for (const e of expected.lowConfidenceEmails ?? []) expect(byValue(e).confidence).toBeLessThan(0.7);
    for (const p of expected.people ?? []) expect(byValue(p).kind).toBe("person");
    for (const f of findings) {
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(f.evidence.length).toBeLessThanOrEqual(200);
      expect(f.confidence).toBeGreaterThan(0);
      expect(f.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("finds the expected addresses, jobs, segment and name", () => {
    if (expected.addresses) {
      const got = findings.filter((f) => f.kind === "address").map((f) => f.data as AddressValue);
      expect(got).toHaveLength(expected.addresses.length);
      for (const want of expected.addresses) expect(got).toContainEqual(expect.objectContaining(want));
    }
    if (expected.jobTitles) expect(values(findings, "job_title")).toEqual([...expected.jobTitles].sort());
    if (expected.segment) expect(values(findings, "segment_hint")).toEqual([expected.segment]);
    if (expected.companyName) {
      const best = findings
        .filter((f) => f.kind === "company_name")
        .sort((a, b) => b.confidence - a.confidence)[0];
      expect(best?.value).toBe(expected.companyName);
    }
  });
});

afterAll(() => {
  // Gate for the rule layer: no false emails or phones on the evaluation set.
  expect(totals.fp).toBe(0);
});
