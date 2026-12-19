import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt, SUPER_ADMIN } from "@/test/render";
import type { OutreachCall, OutreachCampaign, OutreachDraft, OutreachResults } from "@/lib/types";

const campaign = (o: Partial<OutreachCampaign> = {}): OutreachCampaign => ({
  id: "c1",
  projectSlug: "warehousejobs",
  name: "Texas warehouses",
  senderEmail: "bstaley@warehousejobs.com",
  senderName: "Brian Staley, CEO",
  subjectTemplate: "Your {{job_title}} opening",
  bodyTemplate: "Hi {{first_name}}",
  salesCopy: "We help warehouses hire.",
  mediaKitUrl: "https://warehousejobs.com/kit",
  dailyCap: 25,
  sendDays: [1, 2, 3, 4, 5],
  sendStartHour: 9,
  sendEndHour: 16,
  mode: "approval",
  status: "active",
  abTestActive: true,
  abWinner: null,
  createdBy: null,
  createdAt: "2026-12-15T12:00:00Z",
  updatedAt: "2026-12-15T12:00:00Z",
  counts: {
    pending: 3,
    approved: 1,
    rejected: 0,
    sending: 0,
    sent: 4,
    failed: 1,
    cancelled: 0,
    replied: 2,
    bounced: 1,
    unsubscribed: 0,
    clicked: 3,
    calls: 2,
    callsDone: 1,
  },
  pausedReason: null,
  automaticSince: null,
  automaticBy: null,
  generation: null,
  ...o,
});
const draft = (o: Partial<OutreachDraft> = {}): OutreachDraft => ({
  id: "d1",
  campaignId: "c1",
  campaignName: "Texas warehouses",
  senderEmail: "bstaley@warehousejobs.com",
  senderName: "Brian Staley, CEO",
  companyId: "co1",
  companyName: "H-E-B",
  companyDomain: "heb.com",
  contactEmail: "jordan@heb.com",
  contactName: "Jordan Reyes",
  contactTitle: "Recruiter",
  contactSource: "enrichment",
  jobs: [{ id: "j1", title: "Picker", city: "Austin", state: "TX", postedOn: "2026-12-14", url: "u" }],
  variant: "B",
  personalParagraph: "P",
  paragraphFallback: false,
  subject: "Your Picker opening",
  body: "Hi Jordan",
  text: "Hi Jordan\n\n--\nBrian Staley, CEO, WarehouseJobs.com\n100 Congress Ave\n\nYou're receiving this because H-E-B posted an opening.\nUnsubscribe: https://app/u/x",
  status: "pending",
  reviewedBy: null,
  reviewedAt: null,
  rejectReason: null,
  sentAt: null,
  repliedAt: null,
  bouncedAt: null,
  complainedAt: null,
  unsubscribedAt: null,
  lastError: null,
  mediaKitClicks: 0,
  createdAt: "2026-12-15T12:00:00Z",
  ...o,
});
const call = (o: Partial<OutreachCall> = {}): OutreachCall => ({
  id: "k1",
  campaignId: "c1",
  companyId: null,
  companyName: "Acme Cold Storage",
  phone: "+15125550100",
  contactName: "Dana",
  contactTitle: "HR Manager",
  jobs: [],
  talkingPoints: "Acme Cold Storage is hiring:\n• Picker",
  outcome: null,
  notes: null,
  calledBy: null,
  calledAt: null,
  ...o,
});
const results: OutreachResults = {
  A: {
    drafts: 50,
    approved: 50,
    sent: 50,
    replied: 2,
    clicked: 5,
    unsubscribed: 1,
    bounced: 0,
    replyRate: 0.04,
  },
  B: {
    drafts: 50,
    approved: 50,
    sent: 50,
    replied: 4,
    clicked: 9,
    unsubscribed: 0,
    bounced: 0,
    replyRate: 0.08,
  },
  replyRateDifference: 4,
  moreSendsNeeded: 503,
  abTestActive: true,
  abWinner: null,
};
const page = (data: unknown[]) => ({
  status: 200,
  body: { data, meta: { total: data.length, page: 1, pageSize: 20, totalPages: 1 } },
});
const base = {
  "/v1/projects": { status: 200, body: [{ slug: "warehousejobs", name: "WarehouseJobs.com" }] },
};

describe("outreach", () => {
  it("lists campaigns, creates drafts and shows A/B results; only a super admin can end the test", async () => {
    let generated = false;
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns/c1/drafts": () => {
        generated = true;
        return {
          status: 202,
          body: campaign({
            generation: {
              status: "queued",
              requestedBy: "me",
              requestedAt: "2026-12-15T12:00:00Z",
              finishedAt: null,
              result: null,
              error: null,
            },
          }),
        };
      },
      "/v1/outreach/campaigns/c1/results": { status: 200, body: results },
      "/v1/outreach/campaigns": () => ({
        status: 200,
        body: [
          generated
            ? campaign({
                generation: {
                  status: "done",
                  requestedBy: "me",
                  requestedAt: "2026-12-15T12:00:00Z",
                  finishedAt: "2026-12-15T12:01:00Z",
                  result: {
                    created: 3,
                    calls: 1,
                    skipped: { "On the do-not-contact list": 2 },
                    paragraphFallbacks: 1,
                    autoApproved: 0,
                  },
                  error: null,
                },
              })
            : campaign(),
        ],
      }),
    });
    renderAt("/outreach");
    expect(await screen.findByText("Texas warehouses")).toBeInTheDocument();
    expect(
      screen.getByText(/4 sent · 2 replied · 3 opened the media kit · 1 bounced · 0 unsubscribed · 1 failed/),
    ).toBeInTheDocument();
    expect(screen.getByText(/3 waiting for approval/)).toBeInTheDocument();
    expect(screen.getByText("A/B test on")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create drafts" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "3 new drafts to approve, 1 added to the call list. On the do-not-contact list: 2. 1 variant B draft(s)",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Last run");
    expect(
      api.calls.some((c) => c.init?.method === "POST" && c.url.endsWith("/v1/outreach/campaigns/c1/drafts")),
    ).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "A/B results" }));
    expect(await screen.findByText("8.0%")).toBeInTheDocument();
    expect(screen.getByText(/B is ahead by 4 points/)).toHaveTextContent("About 503 more sends per variant");
    expect(screen.queryByRole("button", { name: "End test: keep B" })).not.toBeInTheDocument();
  });

  it("lets a super admin end the A/B test", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/outreach/campaigns/c1/ab-test/end": {
        status: 200,
        body: campaign({ abTestActive: false, abWinner: "B" }),
      },
      "/v1/outreach/campaigns/c1/results": { status: 200, body: results },
      "/v1/outreach/campaigns": { status: 200, body: [campaign()] },
    });
    renderAt("/outreach");
    await userEvent.click(await screen.findByRole("button", { name: "A/B results" }));
    await userEvent.click(await screen.findByRole("button", { name: "End test: keep B" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.url.endsWith("/ab-test/end"))?.init?.body).toBe(
        JSON.stringify({ winner: "B" }),
      ),
    );
  });

  it("shows a super admin why a campaign isn't ready for automatic mode, and switches a ready one on", async () => {
    let on = false;
    const ready = {
      ready: true,
      reasons: [],
      personApprovedSends: 30,
      minApprovedSends: 25,
      rates: { bounce: 0.02, reply: 0.05, unsubscribe: 0 },
      stats: { sent: 30, bounced: 1, replied: 2, unsubscribed: 0 },
    };
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(SUPER_ADMIN),
      "/v1/outreach/campaigns/c1/automatic": { status: 200, body: ready },
      "/v1/outreach/campaigns/c2/automatic": {
        status: 200,
        body: {
          ...ready,
          ready: false,
          reasons: ["It needs 25 emails approved by a person and sent; it has 4"],
          personApprovedSends: 4,
          rates: { bounce: null, reply: null, unsubscribe: null },
        },
      },
      "POST /v1/outreach/campaigns/c1/mode": () => {
        on = true;
        return {
          status: 200,
          body: {
            campaign: campaign({
              mode: "automatic",
              automaticSince: "2026-12-18T15:00:00Z",
              automaticBy: "owner@example.org",
            }),
            draftsBackToQueue: 0,
          },
        };
      },
      "/v1/outreach/campaigns": () => ({
        status: 200,
        body: [
          on
            ? campaign({
                mode: "automatic",
                automaticSince: "2026-12-18T15:00:00Z",
                automaticBy: "owner@example.org",
              })
            : campaign(),
          campaign({ id: "c2", name: "Ohio" }),
        ],
      }),
    });
    renderAt("/outreach");
    const [first, second] = await screen.findAllByRole("button", { name: "Switch to automatic…" });
    await userEvent.click(second!);
    expect(
      await screen.findByText("It needs 25 emails approved by a person and sent; it has 4"),
    ).toBeInTheDocument();
    const ohio = screen.getByLabelText("Automatic mode");
    expect(within(ohio).getByRole("button", { name: "Switch to automatic" })).toBeDisabled();
    await userEvent.click(within(ohio).getByRole("button", { name: "Cancel" }));

    await userEvent.click(first!);
    const panel = await screen.findByLabelText("Automatic mode");
    expect(await within(panel).findByText("30 of 25 needed")).toBeInTheDocument();
    expect(within(panel).getByText("2.0%")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Switch to automatic" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.url.endsWith("/c1/mode"))?.init?.body).toBe(
        JSON.stringify({ mode: "automatic" }),
      ),
    );
    expect(await screen.findByText(/Automatic since .*switched on by owner@example.org/)).toBeInTheDocument();
  });

  it("lets any admin switch an automatic campaign back to approval; only a super admin sees the switch on", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns/c1/mode": {
        status: 200,
        body: { campaign: campaign(), draftsBackToQueue: 2 },
      },
      "/v1/outreach/campaigns": {
        status: 200,
        body: [
          campaign({
            mode: "automatic",
            automaticSince: "2026-12-18T15:00:00Z",
            automaticBy: "owner@example.org",
          }),
          campaign({ id: "c2", name: "Ohio" }),
        ],
      },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderAt("/outreach");
    await userEvent.click(await screen.findByRole("button", { name: "Switch back to approval" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.url.endsWith("/c1/mode"))?.init?.body).toBe(
        JSON.stringify({ mode: "approval" }),
      ),
    );
    expect(screen.queryByRole("button", { name: "Switch to automatic…" })).not.toBeInTheDocument();
  });

  it("creates a campaign and shows why the server refused one", async () => {
    let attempts = 0;
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns": () =>
        ++attempts === 1
          ? {
              status: 422,
              body: {
                error: { code: "VALIDATION_FAILED", message: "Unknown merge field(s): {{frist_name}}" },
              },
            }
          : { status: 201, body: campaign({ status: "draft" }) },
      "/v1/outreach/campaigns": { status: 200, body: [] },
    });
    renderAt("/outreach");
    expect(await screen.findByText("No campaigns yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New campaign" }));
    await userEvent.type(screen.getByLabelText("Name"), "Dallas");
    await userEvent.type(screen.getByLabelText("Media kit link (https)"), "https://warehousejobs.com/kit");
    await userEvent.click(screen.getByLabelText("Sat"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unknown merge field(s): {{frist_name}}");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    const sent = JSON.parse(
      String(api.calls.filter((c) => c.init?.method === "POST").at(-1)!.init!.body),
    ) as Record<string, unknown>;
    expect(sent).toMatchObject({
      projectSlug: "warehousejobs",
      name: "Dallas",
      sendDays: [1, 2, 3, 4, 5, 6],
      dailyCap: 25,
    });
  });

  it("activates a paused campaign", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns/c1/activate": {
        status: 422,
        body: { error: { code: "VALIDATION_FAILED", message: "Add warehousejobs.com's postal address" } },
      },
      "/v1/outreach/campaigns": { status: 200, body: [campaign({ status: "paused" })] },
    });
    renderAt("/outreach");
    await userEvent.click(await screen.findByRole("button", { name: "Activate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("postal address");
    expect(api.calls.some((c) => c.url.endsWith("/activate"))).toBe(true);
  });

  it("shows each draft's full text with the footer and approves selected drafts", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/drafts/review": {
        status: 200,
        body: { approved: 1, rejected: 0, cancelled: 1, skipped: 0 },
      },
      "PATCH /v1/outreach/drafts/d1": { status: 200, body: draft({ subject: "New subject" }) },
      "/v1/outreach/drafts": page([
        draft(),
        draft({
          id: "d2",
          contactEmail: "jobs@acme.test",
          contactName: null,
          contactTitle: null,
          variant: "A",
          paragraphFallback: true,
        }),
      ]),
    });
    renderAt("/outreach?tab=drafts");
    const first = await screen.findByRole("article", { name: "Draft to jordan@heb.com" });
    expect(within(first).getByText("Subject: Your Picker opening")).toBeInTheDocument();
    expect(within(first).getByText(/Unsubscribe: https:\/\/app\/u\/x/)).toBeInTheDocument();
    expect(within(first).getByText(/100 Congress Ave/)).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "Picker" })).toHaveAttribute("href", "u");
    expect(within(first).getByText(/contact from Apollo/)).toBeInTheDocument();
    expect(within(first).getByText(/posted Dec/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("article", { name: "Draft to jobs@acme.test" })).getByText(
        "no personal paragraph",
      ),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Select jordan@heb.com"));
    await userEvent.click(screen.getByLabelText("Select jobs@acme.test"));
    await userEvent.click(screen.getByRole("button", { name: "Approve 2" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 approved, 0 rejected, 1 cancelled (now on the do-not-contact list).",
    );
    expect(JSON.parse(String(api.calls.find((c) => c.url.endsWith("/drafts/review"))!.init!.body))).toEqual({
      decision: "approve",
      ids: ["d1", "d2"],
    });

    await userEvent.click(within(first).getByRole("button", { name: "Edit" }));
    const subject = within(first).getByLabelText("Subject");
    await userEvent.clear(subject);
    await userEvent.type(subject, "New subject");
    await userEvent.click(within(first).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls.some((c) => c.init?.method === "PATCH")).toBe(true));
    expect(JSON.parse(String(api.calls.find((c) => c.init?.method === "PATCH")!.init!.body))).toEqual({
      subject: "New subject",
      body: "Hi Jordan",
    });

    vi.spyOn(window, "prompt").mockReturnValue("Wrong person");
    await userEvent.click(
      within(screen.getByRole("article", { name: "Draft to jobs@acme.test" })).getByRole("button", {
        name: "Reject",
      }),
    );
    await waitFor(() =>
      expect(
        JSON.parse(String(api.calls.filter((c) => c.url.endsWith("/drafts/review")).at(-1)!.init!.body)),
      ).toEqual({ decision: "reject", ids: ["d2"], reason: "Wrong person" }),
    );
  });

  it("shows a campaign paused automatically, and a failed or running draft creation", async () => {
    mockApi({
      ...base,
      "/v1/me": meResponse(),
      "/v1/outreach/campaigns": {
        status: 200,
        body: [
          campaign({
            id: "c1",
            status: "paused",
            pausedReason: "Bounces reached 7.5% of 40 sent (limit 5%)",
          }),
          campaign({
            id: "c2",
            name: "Dallas",
            generation: {
              status: "failed",
              requestedBy: "me",
              requestedAt: "2026-12-15T12:00:00Z",
              finishedAt: "2026-12-15T12:01:00Z",
              result: null,
              error: "database down",
            },
          }),
          campaign({
            id: "c3",
            name: "Houston",
            generation: {
              status: "running",
              requestedBy: "me",
              requestedAt: "2026-12-15T12:00:00Z",
              finishedAt: null,
              result: null,
              error: null,
            },
          }),
        ],
      },
    });
    renderAt("/outreach");
    expect(await screen.findByText(/Paused automatically: Bounces reached 7.5%/)).toBeInTheDocument();
    expect(screen.getByText(/Creating drafts failed: database down/)).toBeInTheDocument();
    expect(screen.getByText(/Creating drafts in the background/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Creating drafts…" })).toBeDisabled();
  });

  it("shows why a draft wasn't sent, send outcomes, and lets a super admin record a complaint", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/outreach/drafts/d1/complaint": { status: 204 },
      "/v1/outreach/drafts": page([
        draft({ status: "sent", sentAt: "2026-12-16T15:00:00Z", repliedAt: "2026-12-16T16:00:00Z" }),
        draft({
          id: "d2",
          contactEmail: "jobs@acme.test",
          status: "cancelled",
          lastError: "On the do-not-contact list",
        }),
        draft({
          id: "d3",
          contactEmail: "b@b.test",
          status: "sent",
          sentAt: "2026-12-16T15:00:00Z",
          bouncedAt: "2026-12-16T15:05:00Z",
          complainedAt: "2026-12-16T17:00:00Z",
        }),
      ]),
    });
    renderAt("/outreach?tab=drafts");
    const sent = await screen.findByRole("article", { name: "Draft to jordan@heb.com" });
    expect(within(sent).getByText("replied")).toBeInTheDocument();
    expect(
      within(screen.getByRole("article", { name: "Draft to jobs@acme.test" }))
        .getByText(/Not sent:/)
        .closest("p"),
    ).toHaveTextContent("Not sent: On the do-not-contact list");
    const bounced = screen.getByRole("article", { name: "Draft to b@b.test" });
    expect(within(bounced).getByText("bounced")).toBeInTheDocument();
    expect(within(bounced).queryByRole("button", { name: "Record spam complaint" })).not.toBeInTheDocument();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(within(sent).getByRole("button", { name: "Record spam complaint" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.init?.method === "POST" && c.url.endsWith("/drafts/d1/complaint"))).toBe(
        true,
      ),
    );
  });

  it("shows the call list with talking points and records an outcome", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "PATCH /v1/outreach/calls/k1": { status: 200, body: call({ outcome: "do_not_call" }) },
      "/v1/outreach/calls": page([call()]),
    });
    renderAt("/outreach?tab=calls");
    const item = await screen.findByRole("article", { name: "Call Acme Cold Storage" });
    expect(within(item).getByRole("link", { name: "(512) 555-0100" })).toHaveAttribute(
      "href",
      "tel:+15125550100",
    );
    expect(within(item).getByText("Ask for Dana, HR Manager")).toBeInTheDocument();
    expect(within(item).getByText(/Acme Cold Storage is hiring/)).toBeInTheDocument();
    await userEvent.type(within(item).getByLabelText("Notes"), "Asked us to stop");
    await userEvent.selectOptions(
      within(item).getByLabelText("Outcome for Acme Cold Storage"),
      "do_not_call",
    );
    await waitFor(() =>
      expect(JSON.parse(String(api.calls.find((c) => c.init?.method === "PATCH")!.init!.body))).toEqual({
        outcome: "do_not_call",
        notes: "Asked us to stop",
      }),
    );
  });
});
