import {
  canonicalJobUrl,
  countryCode,
  excerptOf,
  genericContactOnly,
  htmlToText,
  jobPostingFromHtml,
  matchesPlace,
  normalizeCompany,
  parsePlace,
  parseSitemap,
  postingContact,
  scorePosting,
  stateCode,
} from "@domains/discovery/domain/posting";
import { freshnessOf, freshWindow, postedDay } from "@domains/discovery/domain/posting-dates";

const TZ = "America/Chicago";
const ld = (o: unknown) => `<html><script type="application/ld+json">${JSON.stringify(o)}</script></html>`;

describe("posting dates", () => {
  it("counts 7 calendar days with today included, in the project's time zone", () => {
    expect(freshWindow(new Date("2026-12-15T18:00:00Z"), TZ, 7)).toEqual({
      from: "2026-12-09",
      to: "2026-12-15",
    });
    // 03:00 UTC on the 16th is still the 15th in Chicago.
    expect(freshWindow(new Date("2026-12-16T03:00:00Z"), TZ, 7).to).toBe("2026-12-15");
    expect(freshWindow(new Date("2026-03-03T18:00:00Z"), TZ, 7).from).toBe("2026-02-25");
    expect(freshWindow(new Date("2026-12-15T18:00:00Z"), TZ, 1)).toEqual({
      from: "2026-12-15",
      to: "2026-12-15",
    });
  });

  it.each([
    ["2026-12-14", "2026-12-14"],
    ["2026-12-14T00:00:00+00:00", "2026-12-14"], // Trabajo.org
    ["2026-12-14 00:00:00.000Z", "2026-12-14"], // DHL
    ["2026-11-25T00:00:00.0000000", "2026-11-25"], // Jooble
    ["2026-12-15T17:27:00+0000", "2026-12-15"], // H-E-B
    ["2026-12-15T03:00:00Z", "2026-12-14"], // evening of the 14th in Chicago
    ["2026-12-11T17:09:08.796766+00:00", "2026-12-11"], // FedEx
    [Date.parse("2026-12-11T12:00:00Z"), "2026-12-11"], // Lever
    ["2026-02-31", null],
    ["2026-13-45T10:00:00Z", null],
    ["12/20/2026", null],
    ["3 days ago", null],
    ["", null],
    [null, null],
    [undefined, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [9e15, null],
  ])("reads %p as %p", (raw, day) => expect(postedDay(raw, TZ)).toBe(day));

  it("treats the first day as fresh, the day before as stale, and the future or nothing as undated", () => {
    const w = { from: "2026-12-09", to: "2026-12-15" };
    expect(
      ["2026-12-15", "2026-12-09", "2026-12-08", "2026-12-16", null].map((d) => freshnessOf(d, w)),
    ).toEqual(["fresh", "fresh", "stale", "undated", "undated"]);
  });
});

describe("text and URLs", () => {
  it("turns HTML, also when escaped twice, into readable text", () => {
    expect(htmlToText("<p>Load</p><ul><li>trucks</li><li>pallets &amp; totes</li></ul>")).toBe(
      "Load trucks pallets & totes",
    );
    expect(htmlToText("&lt;p&gt;Pay is &lt;b&gt;$25&lt;/b&gt;&lt;/p&gt;")).toBe("Pay is $25");
  });
  it("keeps a short excerpt that ends on a word", () => {
    expect(excerptOf("")).toBeNull();
    expect(excerptOf("short")).toBe("short");
    const long = excerptOf("warehouse ".repeat(60))!;
    expect(long.length).toBeLessThanOrEqual(301);
    expect(long.endsWith("warehouse…")).toBe(true);
    expect(excerptOf("x".repeat(400))).toHaveLength(261);
  });
  it("gives one address to a page under different tracking links", () => {
    expect(canonicalJobUrl("https://Careers.Heb.com/jobs/1/?utm_source=x&b=2&a=1#top")).toBe(
      "https://careers.heb.com/jobs/1/?a=1&b=2",
    );
    expect(canonicalJobUrl("https://careers.heb.com/jobs/1?")).toBe("https://careers.heb.com/jobs/1");
  });
});

describe("places", () => {
  it("recognises countries and states", () => {
    expect(["US", "usa", "United States of America", "Romania", "uk", "Narnia", 5].map(countryCode)).toEqual([
      "US",
      "US",
      "US",
      "RO",
      "GB",
      null,
      null,
    ]);
    expect([
      stateCode("Texas"),
      stateCode("tx"),
      stateCode("Ilfov"),
      stateCode(" "),
      stateCode(null),
    ]).toEqual(["TX", "TX", "Ilfov", null, null]);
  });
  it.each([
    ["Houston, TX", { city: "Houston", state: "TX", country: "US" }],
    ["Wilmington, DE", { city: "Wilmington", state: "DE", country: "US" }], // not Germany
    ["Los Angeles, CA", { city: "Los Angeles", state: "CA", country: "US" }], // not Canada
    ["Atlanta, Georgia, United States", { city: "Atlanta", state: "GA", country: "US" }],
    ["Texas, United States", { city: null, state: "TX", country: "US" }],
    ["Toronto, Ontario, Canada", { city: "Toronto", state: "Ontario", country: "CA" }],
    ["Berlin, Germany", { city: "Berlin", state: null, country: "DE" }],
    ["United States", { city: null, state: null, country: "US" }],
    ["Texas", { city: null, state: "TX", country: "US" }],
    ["Remote", { city: "Remote", state: null, country: null }],
    ["Springfield, Nowhere", { city: "Springfield", state: "Nowhere", country: null }],
    [null, { city: null, state: null, country: null }],
  ])("parses %p", (raw, place) => expect(parsePlace(raw)).toEqual(place));
  it("matches the cities and states a source is limited to", () => {
    const p = { city: "Houston", state: "Texas" };
    expect([[], ["TX"], ["texas"], ["houston"], ["Houston, TX"]].every((l) => matchesPlace(p, l))).toBe(true);
    expect(matchesPlace(p, ["Dallas, TX", "FL"])).toBe(false);
    expect(matchesPlace({ city: null, state: null }, ["TX"])).toBe(false);
  });
});

describe("relevance: the title decides", () => {
  const rules = {
    keywords: ["warehouse", "forklift", "receiving", "logistics", "material handler"],
    excludes: ["pharmacist", "business development"],
  };
  it.each([
    ["Forklift Operator", "", true],
    ["Material-Handler II", "", true],
    ["Receiving Stocker", "", true],
    ["Staff Pharmacist III", "warehouse logistics receiving", false], // real false match on careers.heb.com
    ["Integrated Warehouse Solutions - Business Development", "warehouse", false], // and on careers.dhl.com
    ["Store Leader", "our warehouse and logistics teams", false],
  ])("%s → %p", (title, text, relevant) =>
    expect(scorePosting({ title, text }, rules).relevant).toBe(relevant),
  );
  it("scores typical jobs higher, up to 1", () => {
    expect(scorePosting({ title: "Forklift Operator", text: "" }, rules).score).toBe(0.7);
    expect(scorePosting({ title: "Forklift Operator", text: "forklift in a warehouse" }, rules).score).toBe(
      0.9,
    );
    expect(scorePosting({ title: "Forklift", text: rules.keywords.join(" ") }, rules).score).toBe(1);
  });
});

describe("hiring contact on a posting", () => {
  it("reads a named person, their email and phone", () => {
    expect(postingContact("Contact Dana Reyes at Dana.Reyes@acme-dist.com or (713) 555-0142 ext 5.")).toEqual(
      { name: "Dana Reyes", email: "dana.reyes@acme-dist.com", phone: "+17135550142" },
    );
    expect(postingContact("Send resume to jobs@acme-dist.com.")).toEqual({
      name: null,
      email: "jobs@acme-dist.com",
      phone: null,
    });
  });
  it.each([
    "We are an equal opportunity employer.",
    "If you need an accommodation, email hrhelp@acme-dist.com or call 713-555-0142.",
    "Email accommodations@acme-dist.com",
    "Questions: noreply@acme-dist.com",
    "Email bossman@gmail.com to apply",
    "Beware of scams. Report them to trust@acme-dist.com",
    "Job ID 1234567 pays $1,234.56",
  ])("takes nothing from: %s", (text) => expect(postingContact(text)).toBeNull());
  it("keeps only shared inboxes where personal data may not be stored", () => {
    expect(genericContactOnly({ name: "Dana Reyes", email: "jobs@x.co", phone: "+1713" })).toEqual({
      name: null,
      email: "jobs@x.co",
      phone: null,
    });
    expect(genericContactOnly({ name: "Dana", email: "dana.reyes@x.co", phone: null })).toBeNull();
    expect(genericContactOnly({ name: null, email: null, phone: "+1713" })).toBeNull();
  });
});

describe("schema.org JobPosting", () => {
  it("reads the shapes real sites use", () => {
    const target = jobPostingFromHtml(
      ld({
        "@type": "JobPosting",
        identifier: "R0000483659",
        datePosted: "2026-12-14",
        title: "Lead Warehouse Worker ",
        employmentType: "Full-time",
        hiringOrganization: { "@type": "Organization", name: "Target" },
        jobLocation: {
          address: { addressLocality: "Joliet", addressRegion: "Illinois", addressCountry: "US" },
        },
        description: "&lt;p&gt;Lead the team&lt;/p&gt;",
      }),
      "https://corporate.target.com/jobs/w36/59/lead",
    );
    expect(target).toEqual({
      externalId: "R0000483659",
      url: "https://corporate.target.com/jobs/w36/59/lead",
      title: "Lead Warehouse Worker",
      companyName: "Target",
      city: "Joliet",
      state: "IL",
      country: "US",
      posted: "2026-12-14",
      updated: null,
      employmentType: "Full-time",
      text: "Lead the team",
      companyUrl: null,
    });
    const graph = jobPostingFromHtml(
      ld({
        "@graph": [
          { "@type": "WebPage" },
          {
            "@type": ["JobPosting"],
            title: "Picker",
            identifier: { value: 77 },
            employmentType: ["FULL_TIME"],
            hiringOrganization: "Acme",
            jobLocation: [{ address: "Houston, TX" }],
          },
        ],
      }),
      "https://x.test/job/1",
    );
    expect(graph).toMatchObject({
      externalId: "77",
      companyName: "Acme",
      city: "Houston",
      state: "TX",
      country: "US",
      posted: null,
    });
    const romania = jobPostingFromHtml(
      ld({
        "@type": "JobPosting",
        title: "Op",
        jobLocation: { address: { addressRegion: "Ilfov", addressCountry: { name: "Romania" } } },
      }),
      "https://x.test/job/2?utm_source=a",
    );
    expect(romania).toMatchObject({
      externalId: "https://x.test/job/2",
      state: "Ilfov",
      country: "RO",
      text: "",
    });
    expect(jobPostingFromHtml(ld({ "@type": "JobPosting", title: "Op" }), "https://x.test/j")).toMatchObject({
      country: null,
      state: null,
    });
  });
  it("finds nothing in pages without one, and survives broken JSON", () => {
    expect(
      jobPostingFromHtml('<script type="application/ld+json">{oops</script>', "https://x.test"),
    ).toBeNull();
    expect(jobPostingFromHtml(ld([{ "@type": "JobPosting" }, 5]), "https://x.test")).toBeNull();
  });
});

it("reads sitemaps and sitemap indexes", () => {
  expect(
    parseSitemap(
      "<urlset><url>\n<loc> https://x.test/job/1?a=1&amp;b=2 </loc><lastmod>2026-12-14</lastmod></url><url><loc>https://x.test/job/2</loc></url><url></url></urlset>",
    ),
  ).toEqual({
    kind: "urls",
    entries: [
      { url: "https://x.test/job/1?a=1&b=2", lastmod: "2026-12-14" },
      { url: "https://x.test/job/2", lastmod: null },
    ],
  });
  expect(
    parseSitemap("<sitemapindex><sitemap><loc>https://x.test/a.xml</loc></sitemap></sitemapindex>").kind,
  ).toBe("index");
});

it("compares company names without their legal endings", () => {
  expect(["Target Corp.", "Target, Inc", "FedEx Ground"].map(normalizeCompany)).toEqual([
    "target",
    "target",
    "fedex ground",
  ]);
  expect(normalizeCompany("Target Hospitality")).not.toBe("target");
});
