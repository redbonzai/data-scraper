import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt, SUPER_ADMIN } from "@/test/render";
import type { OutreachCall, OutreachCampaign, OutreachDraft, OutreachResults } from "@/lib/types";

const campaign = (o: Partial<OutreachCampaign> = {}): OutreachCampaign => ({
  id: "c1", projectSlug: "warehousejobs", name: "Texas warehouses", senderEmail: "bstaley@warehousejobs.com", senderName: "Brian Staley, CEO",
  subjectTemplate: "Your {{job_title}} opening", bodyTemplate: "Hi {{first_name}}", salesCopy: "We help warehouses hire.", mediaKitUrl: "https://warehousejobs.com/kit",
  dailyCap: 25, sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 16, mode: "approval", status: "active", abTestActive: true, abWinner: null,
  createdBy: null, createdAt: "2026-12-15T12:00:00Z", updatedAt: "2026-12-15T12:00:00Z",
  counts: { pending: 3, approved: 1, rejected: 0, sent: 0, cancelled: 0, calls: 2, callsDone: 1 }, ...o,
});
const draft = (o: Partial<OutreachDraft> = {}): OutreachDraft => ({
  id: "d1", campaignId: "c1", campaignName: "Texas warehouses", senderEmail: "bstaley@warehousejobs.com", senderName: "Brian Staley, CEO",
  companyId: "co1", companyName: "H-E-B", companyDomain: "heb.com", contactEmail: "jordan@heb.com", contactName: "Jordan Reyes", contactTitle: "Recruiter",
  contactSource: "enrichment", jobs: [{ id: "j1", title: "Picker", city: "Austin", state: "TX", postedOn: "2026-12-14", url: "u" }], variant: "B",
  personalParagraph: "P", paragraphFallback: false, subject: "Your Picker opening", body: "Hi Jordan",
  text: "Hi Jordan\n\n--\nBrian Staley, CEO, WarehouseJobs.com\n100 Congress Ave\n\nYou're receiving this because H-E-B posted an opening.\nUnsubscribe: https://app/u/x",
  status: "pending", reviewedBy: null, reviewedAt: null, rejectReason: null, sentAt: null, unsubscribedAt: null, mediaKitClicks: 0, createdAt: "2026-12-15T12:00:00Z", ...o,
});
const call = (o: Partial<OutreachCall> = {}): OutreachCall => ({
  id: "k1", campaignId: "c1", companyId: null, companyName: "Acme Cold Storage", phone: "+15125550100", contactName: "Dana", contactTitle: "HR Manager",
  jobs: [], talkingPoints: "Acme Cold Storage is hiring:\n• Picker", outcome: null, notes: null, calledBy: null, calledAt: null, ...o,
});
const results: OutreachResults = {
  A: { drafts: 50, approved: 50, sent: 50, replied: 2, clicked: 5, unsubscribed: 1, bounced: 0, replyRate: 0.04 },
  B: { drafts: 50, approved: 50, sent: 50, replied: 4, clicked: 9, unsubscribed: 0, bounced: 0, replyRate: 0.08 },
  replyRateDifference: 4, moreSendsNeeded: 503, abTestActive: true, abWinner: null,
};
const page = (data: unknown[]) => ({ status: 200, body: { data, meta: { total: data.length, page: 1, pageSize: 20, totalPages: 1 } } });
const base = { "/v1/projects": { status: 200, body: [{ slug: "warehousejobs", name: "WarehouseJobs.com" }] } };

describe("outreach", () => {
  it("lists campaigns, creates drafts and shows A/B results; only a super admin can end the test", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns/c1/drafts": { status: 200, body: { created: 3, calls: 1, skipped: { "On the do-not-contact list": 2 }, paragraphFallbacks: 1 } },
      "/v1/outreach/campaigns/c1/results": { status: 200, body: results },
      "/v1/outreach/campaigns": { status: 200, body: [campaign()] },
    });
    renderAt("/outreach");
    expect(await screen.findByText("Texas warehouses")).toBeInTheDocument();
    expect(screen.getByText(/3 waiting for approval/)).toBeInTheDocument();
    expect(screen.getByText("A/B test on")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create drafts" }));
    expect(await screen.findByRole("status")).toHaveTextContent("3 new drafts to approve, 1 added to the call list. On the do-not-contact list: 2. 1 variant B draft(s)");
    expect(api.calls.some((c) => c.init?.method === "POST" && c.url.endsWith("/v1/outreach/campaigns/c1/drafts"))).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "A/B results" }));
    expect(await screen.findByText("8.0%")).toBeInTheDocument();
    expect(screen.getByText(/B is ahead by 4 points/)).toHaveTextContent("About 503 more sends per variant");
    expect(screen.queryByRole("button", { name: "End test: keep B" })).not.toBeInTheDocument();
  });

  it("lets a super admin end the A/B test", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(SUPER_ADMIN),
      "POST /v1/outreach/campaigns/c1/ab-test/end": { status: 200, body: campaign({ abTestActive: false, abWinner: "B" }) },
      "/v1/outreach/campaigns/c1/results": { status: 200, body: results },
      "/v1/outreach/campaigns": { status: 200, body: [campaign()] },
    });
    renderAt("/outreach");
    await userEvent.click(await screen.findByRole("button", { name: "A/B results" }));
    await userEvent.click(await screen.findByRole("button", { name: "End test: keep B" }));
    await waitFor(() => expect(api.calls.find((c) => c.url.endsWith("/ab-test/end"))?.init?.body).toBe(JSON.stringify({ winner: "B" })));
  });

  it("creates a campaign and shows why the server refused one", async () => {
    let attempts = 0;
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns": () =>
        ++attempts === 1
          ? { status: 422, body: { error: { code: "VALIDATION_FAILED", message: "Unknown merge field(s): {{frist_name}}" } } }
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
    const sent = JSON.parse(String(api.calls.filter((c) => c.init?.method === "POST").at(-1)!.init!.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({ projectSlug: "warehousejobs", name: "Dallas", sendDays: [1, 2, 3, 4, 5, 6], dailyCap: 25 });
  });

  it("activates a paused campaign", async () => {
    const api = mockApi({
      ...base,
      "/v1/me": meResponse(),
      "POST /v1/outreach/campaigns/c1/activate": { status: 422, body: { error: { code: "VALIDATION_FAILED", message: "Add warehousejobs.com's postal address" } } },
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
      "POST /v1/outreach/drafts/review": { status: 200, body: { approved: 1, rejected: 0, cancelled: 1, skipped: 0 } },
      "PATCH /v1/outreach/drafts/d1": { status: 200, body: draft({ subject: "New subject" }) },
      "/v1/outreach/drafts": page([draft(), draft({ id: "d2", contactEmail: "jobs@acme.test", contactName: null, contactTitle: null, variant: "A", paragraphFallback: true })]),
    });
    renderAt("/outreach?tab=drafts");
    const first = await screen.findByRole("article", { name: "Draft to jordan@heb.com" });
    expect(within(first).getByText("Subject: Your Picker opening")).toBeInTheDocument();
    expect(within(first).getByText(/Unsubscribe: https:\/\/app\/u\/x/)).toBeInTheDocument();
    expect(within(first).getByText(/100 Congress Ave/)).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "Picker" })).toHaveAttribute("href", "u");
    expect(within(first).getByText(/contact from Apollo/)).toBeInTheDocument();
    expect(within(first).getByText(/posted Dec/)).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: "Draft to jobs@acme.test" })).getByText("no personal paragraph")).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Select jordan@heb.com"));
    await userEvent.click(screen.getByLabelText("Select jobs@acme.test"));
    await userEvent.click(screen.getByRole("button", { name: "Approve 2" }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 approved, 0 rejected, 1 cancelled (now on the do-not-contact list).");
    expect(JSON.parse(String(api.calls.find((c) => c.url.endsWith("/drafts/review"))!.init!.body))).toEqual({ decision: "approve", ids: ["d1", "d2"] });

    await userEvent.click(within(first).getByRole("button", { name: "Edit" }));
    const subject = within(first).getByLabelText("Subject");
    await userEvent.clear(subject);
    await userEvent.type(subject, "New subject");
    await userEvent.click(within(first).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls.some((c) => c.init?.method === "PATCH")).toBe(true));
    expect(JSON.parse(String(api.calls.find((c) => c.init?.method === "PATCH")!.init!.body))).toEqual({ subject: "New subject", body: "Hi Jordan" });

    vi.spyOn(window, "prompt").mockReturnValue("Wrong person");
    await userEvent.click(within(screen.getByRole("article", { name: "Draft to jobs@acme.test" })).getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(JSON.parse(String(api.calls.filter((c) => c.url.endsWith("/drafts/review")).at(-1)!.init!.body))).toEqual({ decision: "reject", ids: ["d2"], reason: "Wrong person" }),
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
    expect(within(item).getByRole("link", { name: "(512) 555-0100" })).toHaveAttribute("href", "tel:+15125550100");
    expect(within(item).getByText("Ask for Dana, HR Manager")).toBeInTheDocument();
    expect(within(item).getByText(/Acme Cold Storage is hiring/)).toBeInTheDocument();
    await userEvent.type(within(item).getByLabelText("Notes"), "Asked us to stop");
    await userEvent.selectOptions(within(item).getByLabelText("Outcome for Acme Cold Storage"), "do_not_call");
    await waitFor(() =>
      expect(JSON.parse(String(api.calls.find((c) => c.init?.method === "PATCH")!.init!.body))).toEqual({ outcome: "do_not_call", notes: "Asked us to stop" }),
    );
  });
});
