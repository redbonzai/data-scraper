import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { meResponse, mockApi, renderAt } from "@/test/render";
import type { OutreachMailbox, OutreachMailboxes } from "@/lib/types";

const mailbox = (o: Partial<OutreachMailbox> = {}): OutreachMailbox => ({
  id: "m1",
  email: "bstaley@warehousejobs.com",
  status: "connected",
  scopes: [],
  connectedBy: "bstaley@warehousejobs.com",
  connectedAt: "2026-12-18T15:00:00Z",
  lastSentAt: null,
  lastSyncAt: "2026-12-18T16:00:00Z",
  lastSummaryDay: null,
  lastError: null,
  ...o,
});
const data = (o: Partial<OutreachMailboxes> = {}): OutreachMailboxes => ({
  sendingEnabled: true,
  fake: false,
  senders: [
    {
      email: "bstaley@warehousejobs.com",
      name: "Brian Staley, CEO",
      projects: ["warehousejobs"],
      mailbox: mailbox(),
    },
    { email: "support@warehousejobs.com", name: "Support", projects: ["warehousejobs"], mailbox: null },
  ],
  ...o,
});

describe("Settings → Mailboxes", () => {
  it("shows each sender's connection, connects through Google, tests and disconnects", async () => {
    const api = mockApi({
      "/v1/me": meResponse(),
      "POST /v1/outreach/mailboxes/m1/test": { status: 200, body: { to: "me@warehousejobs.com" } },
      "POST /v1/outreach/mailboxes/m1/disconnect": { status: 200, body: mailbox({ status: "disconnected" }) },
      "/v1/outreach/mailboxes": { status: 200, body: data() },
    });
    renderAt("/settings/mailboxes");
    const brian =
      (await screen.findByText(/Brian Staley, CEO/)).closest("div.rounded-lg, [class*='card']") ??
      document.body;
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect mailbox" })).toHaveAttribute(
      "href",
      "/api/v1/outreach/mailboxes/connect?email=support%40warehousejobs.com",
    );
    await userEvent.click(within(brian as HTMLElement).getByRole("button", { name: "Send me a test email" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Test email sent to me@warehousejobs.com");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(api.calls.some((c) => c.url.endsWith("/m1/disconnect"))).toBe(true));
  });

  it("says when sending is off, when Gmail is fake, and asks to reconnect a refused mailbox", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/outreach/mailboxes": {
        status: 200,
        body: data({
          sendingEnabled: false,
          fake: true,
          senders: [
            {
              email: "bstaley@warehousejobs.com",
              name: "Brian",
              projects: ["warehousejobs"],
              mailbox: mailbox({
                status: "needs_reconnect",
                lastError: "Google no longer accepts this mailbox's permission",
              }),
            },
          ],
        }),
      },
    });
    renderAt("/settings/mailboxes");
    expect(await screen.findByText(/Sending is switched off/)).toBeInTheDocument();
    expect(screen.getByText(/Fake Gmail is on/)).toBeInTheDocument();
    expect(screen.getByText(/Google no longer accepts/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect again" })).toBeInTheDocument();
  });

  it("explains the outcome of a connection, and an empty or failed list", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/outreach/mailboxes": { status: 200, body: data({ senders: [] }) },
    });
    renderAt("/settings/mailboxes?error=wrong_account");
    expect(await screen.findByRole("alert")).toHaveTextContent("You signed in to a different Google account");
    expect(await screen.findByText("No senders configured")).toBeInTheDocument();
  });

  it("confirms a new connection and shows a test failure", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "POST /v1/outreach/mailboxes/m1/test": {
        status: 409,
        body: { error: { code: "CONFLICT", message: "Gmail refused access (HTTP 403)" } },
      },
      "/v1/outreach/mailboxes": { status: 200, body: data() },
    });
    renderAt("/settings/mailboxes?connected=bstaley%40warehousejobs.com");
    expect(await screen.findByRole("status")).toHaveTextContent("bstaley@warehousejobs.com is connected.");
    await userEvent.click(await screen.findByRole("button", { name: "Send me a test email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Gmail refused access (HTTP 403)");
  });

  it("offers a retry when the list can't load", async () => {
    mockApi({
      "/v1/me": meResponse(),
      "/v1/outreach/mailboxes": { status: 500, body: { error: { code: "INTERNAL", message: "down" } } },
    });
    renderAt("/settings/mailboxes?error=unknown");
    expect(await screen.findByText(/The mailbox couldn't be connected/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /try again/i })).toBeInTheDocument();
  });
});
