import {
  abResult,
  sampleSizePerGroup,
  variantFor,
  type VariantStats,
} from "@domains/outreach/domain/ab-test";
import { checkEligibility, type EligibilityFacts } from "@domains/outreach/domain/eligibility";
import { signLink, verifyLink } from "@domains/outreach/domain/links";
import { acceptParagraph, paragraphPrompt, talkingPoints } from "@domains/outreach/domain/paragraph";
import {
  footer,
  fullText,
  mergeValues,
  reasonLine,
  renderTemplate,
  unknownFields,
  type DraftJob,
} from "@domains/outreach/domain/render";

const job = (o: Partial<DraftJob> = {}): DraftJob => ({
  id: "j1",
  title: "Warehouse Associate",
  city: "Austin",
  state: "TX",
  postedOn: "2026-12-14",
  url: "https://careers.heb.com/job/1",
  ...o,
});

describe("eligibility", () => {
  const ok: EligibilityFacts = {
    email: "jordan@heb.com",
    personal: true,
    suppressedEmail: false,
    suppressedDomain: false,
    personalData: "full",
    alreadyInCampaign: false,
    contactedRecently: false,
    everReplied: false,
    freshJobs: 1,
  };

  it("lets an eligible contact through", () => {
    expect(checkEligibility(ok)).toEqual({ ok: true });
  });

  it.each<[Partial<EligibilityFacts>, string]>([
    [{ email: null }, "No email address"],
    [{ suppressedEmail: true }, "On the do-not-contact list"],
    [{ suppressedDomain: true }, "On the do-not-contact list"],
    [{ personalData: "generic_inboxes_only" }, "Region keeps generic inboxes only"],
    [{ everReplied: true }, "Already replied"],
    [{ alreadyInCampaign: true }, "Already in this campaign"],
    [{ contactedRecently: true }, "Emailed recently"],
    [{ freshJobs: 0 }, "No fresh job"],
  ])("refuses %o", (change, reason) => {
    expect(checkEligibility({ ...ok, ...change })).toEqual({ ok: false, reason });
  });

  it("allows a shared inbox in a generic-only region", () => {
    expect(checkEligibility({ ...ok, personal: false, personalData: "generic_inboxes_only" })).toEqual({
      ok: true,
    });
  });
});

describe("A/B split", () => {
  it("splits 1,000 contacts within 45–55% and gives each the same variant every time", () => {
    const campaign = "6f1c1a52-3a0e-4a63-9c43-1f0d2b8a7e10";
    const emails = Array.from({ length: 1000 }, (_, i) => `person${i}@company${i % 37}.com`);
    const first = emails.map((e) => variantFor(campaign, e));
    const share = first.filter((v) => v === "A").length / emails.length;
    expect(share).toBeGreaterThanOrEqual(0.45);
    expect(share).toBeLessThanOrEqual(0.55);
    expect(emails.map((e) => variantFor(campaign, e.toUpperCase()))).toEqual(first);
  });

  it("reports reply rates and how many more sends are needed", () => {
    const s = (sent: number, replied: number): VariantStats => ({
      drafts: sent,
      approved: sent,
      sent,
      replied,
      clicked: 0,
      unsubscribed: 0,
      bounced: 0,
    });
    const r = abResult(s(100, 5), s(100, 10));
    expect(r.A.replyRate).toBe(0.05);
    expect(r.B.replyRate).toBe(0.1);
    expect(r.replyRateDifference).toBe(5);
    expect(r.moreSendsNeeded).toBe(sampleSizePerGroup(0.05, 0.1)! - 100);
    expect(sampleSizePerGroup(0.05, 0.1)).toBeGreaterThan(400);
    expect(abResult(s(0, 0), s(10, 1))).toMatchObject({ replyRateDifference: null, moreSendsNeeded: null });
    expect(sampleSizePerGroup(0.1, 0.1)).toBeNull();
    expect(abResult(s(5000, 250), s(5000, 500)).moreSendsNeeded).toBe(0);
  });
});

describe("signed links", () => {
  it("verifies its own tokens only", () => {
    const t = signLink("secret", "unsubscribe", "draft-1");
    expect(verifyLink("secret", "unsubscribe", t)).toBe("draft-1");
    expect(verifyLink("other", "unsubscribe", t)).toBeNull();
    expect(verifyLink("secret", "media-kit", t)).toBeNull();
    expect(verifyLink("secret", "unsubscribe", t.replace("draft-1", "draft-2"))).toBeNull();
    expect(verifyLink("secret", "unsubscribe", "nodot")).toBeNull();
    expect(verifyLink("secret", "unsubscribe", "draft-1.short")).toBeNull();
  });
});

describe("rendering", () => {
  const values = mergeValues({
    contactName: "Jordan Reyes",
    companyName: "H-E-B",
    jobs: [job(), job({ id: "j2", title: "Forklift Operator" }), job({ id: "j3", title: "Picker" })],
    personalParagraph: null,
    mediaKitLink: "https://app.test/api/v1/o/m/x",
    senderName: "Brian Staley, CEO",
  });

  it("fills merge fields and collapses an empty paragraph", () => {
    expect(values).toMatchObject({
      first_name: "Jordan",
      job_titles: "Warehouse Associate, Forklift Operator and Picker",
      location: "Austin, TX",
      posted_date: "December 14",
    });
    const body = renderTemplate(
      "Hi {{first_name}},\n\n{{personal_paragraph}}\n\nSee {{ media_kit_link }}.\n",
      values,
    );
    expect(body).toBe("Hi Jordan,\n\nSee https://app.test/api/v1/o/m/x.");
    expect(renderTemplate("{{nope}}x", values)).toBe("x");
  });

  it("falls back when names or jobs are missing", () => {
    const v = mergeValues({
      contactName: null,
      companyName: "Acme",
      jobs: [job({ city: null, state: null, postedOn: null })],
      personalParagraph: "P.",
      mediaKitLink: "m",
      senderName: "S",
    });
    expect(v).toMatchObject({
      first_name: "there",
      name: "there",
      location: "",
      posted_date: "",
      job_titles: "Warehouse Associate",
    });
    expect(
      mergeValues({
        contactName: "A",
        companyName: "Acme",
        jobs: [],
        personalParagraph: null,
        mediaKitLink: "m",
        senderName: "S",
      }),
    ).toMatchObject({ job_title: "", location: "" });
  });

  it("finds unknown merge fields", () => {
    expect(unknownFields("{{first_name}} {{frist_name}} {{frist_name}} {{ company }}")).toEqual([
      "frist_name",
    ]);
  });

  it("always ends with the footer: sender, postal address, reason and unsubscribe", () => {
    const f = footer({
      senderName: "Brian Staley, CEO",
      postalAddress: "1 Main St, Austin, TX",
      reason: reasonLine("H-E-B", [job()]),
      unsubscribeUrl: "https://app.test/api/v1/o/u/t",
    });
    const text = fullText("Hello\n", f);
    expect(text).toBe(
      'Hello\n\n--\nBrian Staley, CEO, WarehouseJobs.com\n1 Main St, Austin, TX\n\nYou\'re receiving this because H-E-B posted an opening for "Warehouse Associate" in Austin, TX.\nUnsubscribe: https://app.test/api/v1/o/u/t',
    );
    expect(reasonLine("H-E-B", [job(), job()])).toContain("posted 2 warehouse openings");
    expect(reasonLine("H-E-B", [])).toBe("You're receiving this because H-E-B is hiring.");
    expect(reasonLine("H-E-B", [job({ city: null, state: null })])).toBe(
      'You\'re receiving this because H-E-B posted an opening for "Warehouse Associate".',
    );
  });
});

describe("Claude's paragraph", () => {
  const sources = "Reach 40,000 warehouse workers in Texas. Warehouse Associate Austin TX";
  const good =
    "Your Warehouse Associate opening in Austin is exactly the kind of role our audience looks for. WarehouseJobs.com puts it in front of 40,000 warehouse workers in Texas.";

  it("builds a prompt limited to the job and the sales copy", () => {
    const p = paragraphPrompt({
      companyName: "H-E-B",
      contactName: null,
      jobs: [job(), job({ city: null })],
      excerpts: ["Day shift", ""],
      salesCopy: "Reach workers.",
    });
    expect(p.system).toContain("Use only facts");
    expect(p.prompt).toContain("- Warehouse Associate (Austin, TX): Day shift");
    expect(p.prompt).toContain("Recipient: the hiring team");
    expect(p.prompt).toContain("Reach workers.");
  });

  it("accepts a plain paragraph and trims quotes", () => {
    expect(acceptParagraph(`"${good}"`, sources)).toBe(good);
  });

  it.each([
    ["too short", "Short."],
    ["too long", "a ".repeat(300)],
    ["link", `${good} See https://x.co`],
    ["email", `${good} Write to a@b.co`],
    ["placeholder", `${good} {{name}}`],
    ["phone", `${good} Call 512-555-0100 today.`],
    ["greeting", `Hi Jordan, ${good}`],
    ["sign-off", `${good} Best regards`],
    [
      "made-up number",
      "Your Warehouse Associate opening in Austin is a great fit. We fill roles 3x faster than job boards.",
    ],
    [
      "too many sentences",
      "One thing here. Two thing here. Three thing here. Four thing here. Five thing here.",
    ],
  ])("refuses %s", (_label, text) => {
    expect(acceptParagraph(text, sources)).toBeNull();
  });

  it("writes call talking points without AI", () => {
    const many = Array.from({ length: 7 }, (_, i) => job({ id: `j${i}`, title: `Role ${i}` }));
    const t = talkingPoints("H-E-B", many, "We reach workers. We post fast. We also do more.");
    expect(t).toContain("H-E-B is hiring:");
    expect(t).toContain("• Role 0, Austin, TX (posted 2026-12-14)");
    expect(t).toContain("…and 2 more");
    expect(t).toContain("Offer: We reach workers. We post fast.");
    expect(talkingPoints("Acme", [job({ city: null, postedOn: null })], "")).toContain(
      "• Warehouse Associate\n",
    );
  });
});
