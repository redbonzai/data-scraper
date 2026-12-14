import {
  canonicalSocial,
  emailRole,
  extractEmails,
  extractPhones,
  nameFromEmail,
} from "@domains/extraction/domain/contact-extractors";
import { defaultCountryFor, extractRules } from "@domains/extraction/domain/extract-rules";
import { clamp01, dedupeFindings, type Finding, type PageContext } from "@domains/extraction/domain/finding";
import { parseDocument } from "@domains/extraction/domain/html-document";
import {
  extractCompanyName,
  extractDescription,
  extractJobTitles,
  extractSegmentHints,
  nameFromDomain,
} from "@domains/extraction/domain/profile-extractors";
import {
  addressKey,
  countryCode,
  extractJsonLd,
  formatAddress,
} from "@domains/extraction/domain/structured-extractors";

const ctx = (over: Partial<PageContext> = {}): PageContext => ({
  url: "https://acme.com/",
  pageType: "home",
  siteDomain: "acme.com",
  defaultCountry: "US",
  ...over,
});
const doc = (body: string, head = "") =>
  parseDocument(`<html><head>${head}</head><body>${body}</body></html>`, "https://acme.com/");

describe("email helpers", () => {
  it.each([
    ["careers", "hiring"],
    ["hr", "hiring"],
    ["sales", "sales"],
    ["info", "general"],
    ["contact-us", "general"],
    ["dispatch", "operations"],
    ["billing", "billing"],
    ["press", "marketing"],
    ["jane", null],
  ])("role of %s is %s", (local, role) => expect(emailRole(local)).toBe(role));

  it("derives names only from first.last style addresses", () => {
    expect(nameFromEmail("jane.smith")).toBe("Jane Smith");
    expect(nameFromEmail("jane_doe")).toBe("Jane Doe");
    expect(nameFromEmail("jsmith")).toBeNull();
    expect(nameFromEmail("sales.team")).toBeNull();
    expect(nameFromEmail("a.b.c")).toBeNull();
  });

  it("scores same-site above free mail above other domains", () => {
    const found = extractEmails(doc("a@acme.com b@gmail.com c@other.com"), ctx());
    const conf = Object.fromEntries(found.map((f) => [f.value, f.confidence]));
    expect(conf["a@acme.com"]).toBeGreaterThan(conf["b@gmail.com"]);
    expect(conf["b@gmail.com"]).toBeGreaterThan(conf["c@other.com"]);
  });

  it("ignores obfuscated emails on other domains and malformed mailto links", () => {
    expect(extractEmails(doc('jane [at] other [dot] com <a href="mailto:nope">x</a>'), ctx())).toEqual([]);
  });

  it("reads obfuscated emails on the site's own domain", () => {
    expect(extractEmails(doc("write jane (at) acme (dot) com"), ctx()).map((f) => f.value)).toEqual([
      "jane@acme.com",
    ]);
  });
});

describe("phones", () => {
  it("labels hiring numbers and skips invalid tel links", () => {
    const found = extractPhones(
      doc('<p>HR line: (312) 555-0144</p><a href="tel:000">bad</a><a href="tel:+13125550145">Sales</a>'),
      ctx(),
    );
    expect(found.find((f) => f.value === "+13125550144")?.data).toMatchObject({ role: "hiring" });
    expect(found.find((f) => f.value === "+13125550145")?.data).toMatchObject({ role: "sales" });
    expect(found).toHaveLength(2);
  });
});

describe("social links", () => {
  it.each([
    ["https://www.linkedin.com/company/acme/about/", "https://linkedin.com/company/acme"],
    ["https://twitter.com/acme?lang=en", "https://x.com/acme"],
    ["https://m.facebook.com/acme", "https://facebook.com/acme"],
    ["https://www.tiktok.com/@acme/video/1", "https://tiktok.com/@acme"],
    ["https://www.youtube.com/channel/UC123", "https://youtube.com/channel/UC123"],
  ])("canonicalises %s", (href, url) => expect(canonicalSocial(href)?.url).toBe(url));

  it.each([
    "https://www.linkedin.com/shareArticle?url=x",
    "https://twitter.com/intent/tweet",
    "https://instagram.com/p/abc",
    "not a url",
    "https://acme.com/x",
    "https://www.youtube.com/watch?v=1",
  ])("rejects %s", (href) => expect(canonicalSocial(href)).toBeNull());
});

describe("JSON-LD", () => {
  it("reads people and ignores invalid phones and non-social sameAs", () => {
    const html = `<script type="application/ld+json">[
      {"@type":"Organization","name":"Acme","telephone":"123","sameAs":["https://acme.com/about", 5]},
      {"@type":"Person","name":"Jane Smith","jobTitle":"HR Director","email":"mailto:Jane@Acme.com","telephone":"+1 312 555 0150"},
      {"@type":"PostalAddress","addressLocality":"Chicago","addressCountry":{"@type":"Country","name":"United States"}},
      {"@type":"PostalAddress"}
    ]</script>`;
    const found = extractJsonLd(parseDocument(html, "https://acme.com/"), ctx());
    expect(found.map((f) => f.kind).sort()).toEqual(["address", "company_name", "person"]);
    expect(found.find((f) => f.kind === "person")?.data).toEqual({
      name: "Jane Smith",
      title: "HR Director",
      email: "jane@acme.com",
      phone: "+13125550150",
    });
    expect(found.find((f) => f.kind === "address")?.data).toMatchObject({ city: "Chicago", country: "US" });
  });

  it("normalises countries and formats addresses", () => {
    expect(countryCode("uk")).toBe("GB");
    expect(countryCode("Mexico")).toBe("MX");
    expect(countryCode("Narnia")).toBeNull();
    expect(countryCode(null)).toBeNull();
    const a = {
      line1: "1 Main St",
      line2: "Ste 2",
      city: "Austin",
      region: "TX",
      postalCode: "78701",
      country: "US",
    };
    expect(formatAddress(a)).toBe("1 Main St, Ste 2, Austin, TX 78701, US");
    expect(addressKey(a)).toBe("1mainst|austin|tx|78701|us");
  });
});

describe("company profile", () => {
  it("derives a name from the domain", () => {
    expect(nameFromDomain("www.acme-cold-storage.com")).toBe("Acme Cold Storage");
  });

  it("uses the title segment that matches the domain, and nothing when none does", () => {
    expect(extractCompanyName(doc("", "<title>Home | Acme Inc</title>"), ctx())[0]?.value).toBe("Acme Inc");
    expect(extractCompanyName(doc("", "<title>Welcome | Best Warehouses</title>"), ctx())).toEqual([]);
    expect(extractCompanyName(doc("", "<title>Acme Inc</title>"), ctx({ pageType: "careers" }))).toEqual([]);
  });

  it("keeps descriptions of reasonable length only", () => {
    expect(extractDescription(doc("", '<meta name="description" content="Short">'))).toEqual([]);
    expect(
      extractDescription(
        doc("", '<meta name="description" content="Warehousing and 3PL in Ohio since 1990.">'),
      ),
    ).toHaveLength(1);
  });

  it("only reads job titles on careers pages and skips sentences", () => {
    const body = "<h3>Forklift Operator</h3><p><strong>We are hiring a warehouse associate.</strong></p>";
    expect(extractJobTitles(doc(body), ctx())).toEqual([]);
    expect(extractJobTitles(doc(body), ctx({ pageType: "careers" })).map((f) => f.value)).toEqual([
      "Forklift Operator",
    ]);
  });

  it("flags staffing agencies from the title alone", () => {
    expect(extractSegmentHints(doc("", "<title>Acme | Temporary staffing agency</title>"))).toHaveLength(1);
    expect(extractSegmentHints(doc("<p>We run warehouses.</p>"))).toEqual([]);
  });
});

describe("shared helpers", () => {
  it("clamps and dedupes, merging data and keeping the best confidence", () => {
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(-1)).toBe(0);
    const f = (confidence: number, data: Record<string, unknown>): Finding => ({
      kind: "email",
      value: "a@acme.com",
      confidence,
      data: data,
      evidence: "e",
      method: "text",
    });
    const [one] = dedupeFindings([f(0.6, { role: "sales" }), f(0.9, { sameSite: true })]);
    expect(one).toMatchObject({ confidence: 0.9, data: { role: "sales", sameSite: true } });
  });

  it("picks the phone country from the TLD", () => {
    expect(defaultCountryFor("acme.co.uk")).toBe("GB");
    expect(defaultCountryFor("acme.com")).toBe("US");
  });

  it("is deterministic", () => {
    const html = '<a href="mailto:info@acme.com">x</a> Call 312-555-0160';
    expect(extractRules(html, ctx())).toEqual(extractRules(html, ctx()));
  });
});

describe("edge cases", () => {
  it("skips tracking hashes, junk subdomains and image names", () => {
    const found = extractEmails(
      doc("abcdef0123456789abcd@acme.com x@o1.ingest.sentry.io logo@2x.png"),
      ctx(),
    );
    expect(found).toEqual([]);
  });

  it("uses the number as evidence for bare tel links and the slug for unnamed LinkedIn people", () => {
    const found = extractRules(
      '<a href="tel:+13125550170"></a><a href="https://www.linkedin.com/in/jane-doe"></a>',
      ctx(),
    );
    expect(found.find((f) => f.kind === "phone")?.evidence).toBe("(312) 555-0170");
    expect(found.find((f) => f.kind === "person")).toMatchObject({
      evidence: "https://linkedin.com/in/jane-doe",
      data: { name: "jane-doe" },
    });
  });

  it("ignores broken JSON-LD and unparseable links, and reads trailing-comma JSON-LD", () => {
    const html =
      '<script type="application/ld+json">{not json</script><script type="application/ld+json"></script>' +
      '<script type="application/ld+json">{"@type":"Person","name":"Bo Li",}</script><a href="http://[bad">x</a>';
    const d = parseDocument(html, "https://acme.com/");
    expect(d.jsonLd).toHaveLength(1);
    const [person] = extractJsonLd(d, ctx());
    expect(person).toMatchObject({
      evidence: "Bo Li",
      data: { name: "Bo Li", title: null, email: null, phone: null },
    });
  });

  it("skips empty microdata addresses and defaults the country", () => {
    const html =
      '<div itemscope itemtype="https://schema.org/PostalAddress"></div><div itemscope itemtype="https://schema.org/PostalAddress"><span itemprop="addressLocality">Reno</span></div>';
    const found = extractRules(html, ctx());
    expect(found.filter((f) => f.kind === "address").map((f) => f.data)).toEqual([
      expect.objectContaining({ city: "Reno", country: "US" }),
    ]);
  });
});
