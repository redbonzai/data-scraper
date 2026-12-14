import { ValidationError } from "@core/error";
import { countryOf, triageRules } from "@domains/discovery/domain/rules";
import {
  estimateCredits,
  isValidCron,
  normalizeProfileInput,
  planExecutions,
  type SearchProfileInput,
} from "@domains/discovery/domain/search-profile";
import { monthStart } from "@domains/discovery/domain/search-run";
import { hitDomain, scoreHit, triageHit, type TriageRules } from "@domains/discovery/domain/triage";
import { searchHitAccepted, searchProfileChanged } from "@domains/discovery/events/discovery.events";
import {
  toSearchHit,
  toSearchProfile,
  toSearchRun,
} from "@domains/discovery/infrastructure/discovery.mapper";

const input = (o: Partial<SearchProfileInput> = {}): SearchProfileInput => ({
  name: "P",
  queries: ["warehouse jobs"],
  locations: [],
  locationSource: "explicit",
  segments: [],
  excludeDomains: [],
  provider: null,
  schedule: null,
  maxResultsPerQuery: 10,
  freshnessDays: 7,
  active: true,
  ...o,
});
const rulesFor = { providers: ["serper", "brave"], segments: ["smb_employer", "enterprise"] };

describe("search profile rules", () => {
  it("normalizes input", () => {
    const n = normalizeProfileInput(
      input({
        name: "  Spaced  ",
        queries: [" a  b ", "a b", ""],
        locations: [" Houston ", "Houston", ""],
        excludeDomains: ["https://WWW.Indeed.com/jobs", "indeed.com"],
        segments: ["enterprise", "enterprise"],
        schedule: "  ",
        provider: "brave",
      }),
      rulesFor,
    );
    expect(n).toMatchObject({
      name: "Spaced",
      queries: ["a b"],
      locations: ["Houston"],
      excludeDomains: ["indeed.com"],
      segments: ["enterprise"],
      schedule: null,
      provider: "brave",
    });
    expect(normalizeProfileInput(input({ schedule: "0 3 * * 1" }), rulesFor).schedule).toBe("0 3 * * 1");
  });

  it("lists every problem", () => {
    try {
      normalizeProfileInput(
        input({
          name: " ",
          queries: [],
          locations: Array.from({ length: 501 }, (_, i) => `L${i}`),
          excludeDomains: ["not a domain", ...Array.from({ length: 201 }, (_, i) => `d${i}.com`)],
          segments: ["x"],
          provider: "bing",
          schedule: "* * *",
          maxResultsPerQuery: 0,
          freshnessDays: 91,
        }),
        rulesFor,
      );
      fail("expected ValidationError");
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      const issues = (err as ValidationError).details!.issues as string[];
      expect(issues.map((i) => i.split(":")[0])).toEqual([
        "name",
        "queries",
        "locations",
        "excludeDomains",
        "excludeDomains",
        "segments",
        "provider",
        "schedule",
        "maxResultsPerQuery",
        "freshnessDays",
      ]);
    }
    expect(() =>
      normalizeProfileInput(input({ queries: Array.from({ length: 51 }, (_, i) => `q ${i}`) }), rulesFor),
    ).toThrow(ValidationError);
  });

  it("validates cron, plans executions and estimates credits", () => {
    expect(isValidCron("0 3 * * *")).toBe(true);
    expect(isValidCron("0 3 * *")).toBe(false);
    expect(isValidCron("99 3 * * *")).toBe(false);
    expect(planExecutions({ queries: ["a", "b"], locations: ["X", "Y"] })).toEqual([
      { query: "a", location: "X" },
      { query: "a", location: "Y" },
      { query: "b", location: "X" },
      { query: "b", location: "Y" },
    ]);
    expect(planExecutions({ queries: ["a"], locations: [] })).toEqual([{ query: "a", location: null }]);
    expect([estimateCredits(10), estimateCredits(11), estimateCredits(100)]).toEqual([1, 2, 2]);
    expect(monthStart(new Date("2026-12-13T20:00:00Z"))).toEqual(new Date("2026-12-01T00:00:00Z"));
  });
});

describe("hit triage", () => {
  const rules: TriageRules = {
    positive: ["warehouse", "forklift", "distribution center"],
    negative: ["real estate", "nurse"],
    minScore: 0.6,
    excludeDomains: new Set(["indeed.com"]),
    listingDomains: new Set(["yelp.com"]),
    watchlist: new Set(["dhl.com"]),
  };

  it("scores by where keywords appear and penalizes negatives", () => {
    expect(scoreHit({ url: "https://a.com", title: "Warehouse jobs", snippet: null }, rules).score).toBe(0.5);
    expect(
      scoreHit({ url: "https://a.com", title: "Warehouse", snippet: "warehouse team" }, rules).score,
    ).toBe(0.75);
    expect(
      scoreHit({ url: "https://a.com/forklift", title: "Warehouse", snippet: "forklift" }, rules).score,
    ).toBe(1);
    const neg = scoreHit(
      { url: "https://a.com", title: "Warehouse real-estate", snippet: "Warehouse for sale" },
      rules,
    );
    expect(neg).toMatchObject({ score: 0.35, negatives: ["real estate"] });
    expect(
      scoreHit(
        { url: "https://a.com", title: "rewarehoused", snippet: null },
        { positive: ["warehouse", " "], negative: [] },
      ).score,
    ).toBe(0);
    expect(
      scoreHit({ url: "https://a.com", title: "distribution-center", snippet: null }, rules).matched,
    ).toEqual(["distribution center"]);
  });

  it("decides in order: unusable, excluded, listing, duplicate, watchlist, threshold", () => {
    const seen = new Set<string>();
    const t = (url: string, title: string | null = "Warehouse forklift jobs") =>
      triageHit({ url, title, snippet: null }, rules, seen);
    expect(t("ftp://x.com").decision).toBe("excluded");
    expect(t("not a url")).toMatchObject({ decision: "excluded", domain: "" });
    expect(t("https://www.indeed.com/q").decision).toBe("excluded");
    expect(t("https://m.yelp.com/biz").decision).toBe("listing");
    expect(t("https://acme.com/a")).toMatchObject({
      decision: "accepted",
      domain: "acme.com",
      reasons: ["+warehouse", "+forklift"],
    });
    expect(t("https://jobs.acme.com/b").decision).toBe("duplicate");
    expect(t("https://www.dhl.com/careers", "DHL").reasons).toContain("enterprise watchlist");
    expect(t("https://nurse.com", "Warehouse nurse").decision).toBe("below_threshold");
    expect(hitDomain("https://sub.example.co.uk/x")).toBe("example.co.uk");
    expect(hitDomain("https://localhost/")).toBeNull();
  });

  it("builds rules from the project and maps countries", () => {
    const r = triageRules(
      { excludeDomains: ["a.com"] },
      {
        relevance: { keywords_positive: ["w"], keywords_negative: ["n"], min_score: 0.5 },
        enterprise_watchlist: ["dhl.com"],
      },
      ["yelp.com"],
    );
    expect(r).toMatchObject({ positive: ["w"], negative: ["n"], minScore: 0.5 });
    expect([...r.excludeDomains, ...r.listingDomains, ...r.watchlist]).toEqual([
      "a.com",
      "yelp.com",
      "dhl.com",
    ]);
    expect(countryOf("Houston, Texas, United States")).toBe("US");
    expect(countryOf("Toronto, Ontario, Canada")).toBe("CA");
    expect(countryOf("Somewhere, Mars")).toBe("US");
    expect(countryOf(null)).toBe("US");
  });
});

describe("events and mappers", () => {
  it("builds events and maps rows", () => {
    const at = new Date(0);
    expect(
      searchHitAccepted(
        { hitId: "h", runId: "r", profileId: "p", projectSlug: "wj", url: "u", domain: "d", score: 1 },
        at,
      ),
    ).toMatchObject({
      name: "SearchHitAccepted",
      aggregateId: "r",
      occurredAt: at,
    });
    expect(searchProfileChanged("p", "wj", null)).toMatchObject({
      name: "SearchProfileChanged",
      payload: { profileId: "p", actor: null },
    });
    const row = {
      id: "p",
      projectSlug: "wj",
      name: "n",
      source: "ui",
      queries: [],
      locations: [],
      locationSource: "explicit",
      segments: [],
      excludeDomains: [],
      provider: null,
      schedule: null,
      maxResultsPerQuery: 10,
      freshnessDays: 7,
      active: true,
      createdAt: at,
      updatedAt: at,
    };
    expect(toSearchProfile(row as never)).toEqual(row);
    const run = toSearchRun({
      id: "r",
      profileId: "p",
      status: "queued",
      trigger: "manual",
      requestedBy: null,
      queriesPlanned: 1,
      queriesExecuted: 0,
      queriesSkippedFresh: 0,
      hits: 0,
      hitsAccepted: 0,
      costUsd: { toString: () => "0.002" },
      startedAt: null,
      finishedAt: null,
      error: null,
      createdAt: at,
      profile: { projectSlug: "wj", name: "n" },
    } as never);
    expect(run).toMatchObject({ costUsd: 0.002, projectSlug: "wj", profileName: "n" });
    const hit = {
      id: "h",
      runId: "r",
      query: "q",
      location: null,
      rank: 1,
      url: "u",
      title: null,
      snippet: null,
      domain: "d",
      score: 1,
      decision: "accepted",
      reasons: [],
      createdAt: at,
    };
    const { createdAt: _c, ...view } = hit;
    expect(toSearchHit(hit as never)).toEqual(view);
  });
});
