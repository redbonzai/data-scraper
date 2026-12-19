import { FakeMailProvider } from "@domains/outreach/adapters/fake-mail-provider";
import { MailProviderError } from "@domains/outreach/adapters/mail-provider.port";
import {
  addressOf,
  bounceRateExceeded,
  classifyIncoming,
  failedRecipient,
  type IncomingHeaders,
} from "@domains/outreach/domain/incoming";
import {
  buildMessage,
  domainOf,
  encodeWord,
  formatAddress,
  headerSafe,
  toGmailRaw,
} from "@domains/outreach/domain/message";
import { localTime, startOfLocalDay, windowOpen } from "@domains/outreach/domain/schedule";
import { TokenCipher } from "@domains/outreach/infrastructure/token-cipher";

describe("send schedule", () => {
  const w = { sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 16 };

  it("reads local weekday, hour and day", () => {
    expect(localTime(new Date("2026-12-18T23:30:00Z"), "America/Chicago")).toEqual({
      weekday: 5,
      hour: 17,
      minute: 30,
      day: "2026-12-18",
    });
  });

  it("opens only on send days between the hours, in the project's time zone", () => {
    expect(windowOpen(new Date("2026-12-18T15:00:00Z"), "America/Chicago", w)).toBe(true); // Fri 9:00
    expect(windowOpen(new Date("2026-12-18T14:59:00Z"), "America/Chicago", w)).toBe(false); // Fri 8:59
    expect(windowOpen(new Date("2026-12-18T22:00:00Z"), "America/Chicago", w)).toBe(false); // Fri 16:00
    expect(windowOpen(new Date("2026-12-19T16:00:00Z"), "America/Chicago", w)).toBe(false); // Sat
  });

  it.each([
    ["2026-12-18T23:30:00Z", "America/Chicago", "2026-12-18T06:00:00.000Z"],
    ["2026-12-19T06:00:30Z", "America/Chicago", "2026-12-19T06:00:00.000Z"],
    ["2026-03-08T12:00:00Z", "America/Chicago", "2026-03-08T06:00:00.000Z"], // DST starts that night
    ["2026-07-01T12:00:00Z", "America/Chicago", "2026-07-01T05:00:00.000Z"], // CDT
    ["2026-12-18T11:00:00Z", "Pacific/Kiritimati", "2026-12-18T10:00:00.000Z"], // UTC+14
    ["2026-12-18T11:00:00Z", "Etc/GMT+12", "2026-12-17T12:00:00.000Z"], // UTC-12
    ["2026-12-18T00:00:00Z", "UTC", "2026-12-18T00:00:00.000Z"],
  ])("finds local midnight for %s in %s", (now, tz, midnight) => {
    expect(startOfLocalDay(new Date(now), tz).toISOString()).toBe(midnight);
  });
});

describe("outgoing message", () => {
  const base = {
    from: { email: "bstaley@warehousejobs.com", name: "Brian Staley, CEO" },
    to: { email: "jordan@heb.com", name: "Jordan Reyes" },
    subject: "Your Picker opening",
    text: "Hi Jordan,\n\nBody line.",
    messageId: "d1@warehousejobs.com",
    unsubscribeUrl: "https://app.test/api/v1/o/u/tok",
    date: new Date("2026-12-18T15:00:00Z"),
  };
  const decode = (raw: string) => {
    const [head, body] = raw.split("\r\n\r\n");
    return {
      head: head ?? "",
      body: Buffer.from((body ?? "").replace(/\r\n/g, ""), "base64").toString("utf8"),
    };
  };

  it("builds plain-text UTF-8 with one-click unsubscribe headers", () => {
    const { head, body } = decode(buildMessage(base));
    expect(head).toContain('From: "Brian Staley, CEO" <bstaley@warehousejobs.com>');
    expect(head).toContain('To: "Jordan Reyes" <jordan@heb.com>');
    expect(head).toContain("Subject: Your Picker opening");
    expect(head).toContain("Message-ID: <d1@warehousejobs.com>");
    expect(head).toContain("Date: Fri, 18 Dec 2026 15:00:00 +0000");
    expect(head).toContain("List-Unsubscribe: <https://app.test/api/v1/o/u/tok>");
    expect(head).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    expect(head).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(body).toBe("Hi Jordan,\r\n\r\nBody line.");
  });

  it("can't be used to add headers, and encodes non-ASCII", () => {
    const { head } = decode(
      buildMessage({
        ...base,
        subject: "Hi\r\nBcc: evil@x.com",
        to: { email: "jordan@heb.com", name: 'José "J"\nBcc: x' },
        unsubscribeUrl: null,
      }),
    );
    expect(head).not.toMatch(/^Bcc:/m);
    expect(head).toContain("Subject: Hi Bcc: evil@x.com");
    expect(head).toMatch(/^To: =\?UTF-8\?B\?[^?]+\?= <jordan@heb.com>$/m);
    expect(head).not.toContain("List-Unsubscribe");
    expect(encodeWord("Café")).toBe(`=?UTF-8?B?${Buffer.from("Café").toString("base64")}?=`);
    expect(formatAddress({ email: "a@b.co", name: 'Say "hi"' })).toBe('"Say \\"hi\\"" <a@b.co>');
    expect(formatAddress({ email: "a@b.co" })).toBe("<a@b.co>");
    expect(() => formatAddress({ email: "a@b.co>\r\nBcc: x@y.z" })).toThrow(/valid email/);
    expect(headerSafe(" a\u0000b\u007f ")).toBe("a b");
  });

  it("wraps long bodies and encodes for Gmail", () => {
    const raw = buildMessage({ ...base, text: "x".repeat(500) });
    expect(
      raw
        .split("\r\n\r\n")[1]
        ?.split("\r\n")
        .every((l) => l.length <= 76),
    ).toBe(true);
    expect(Buffer.from(toGmailRaw(raw), "base64url").toString("utf8")).toBe(raw);
    expect(domainOf("A@WarehouseJobs.com")).toBe("warehousejobs.com");
    expect(domainOf("nope")).toBe("localhost");
  });
});

describe("incoming mail", () => {
  const h = (o: Partial<IncomingHeaders>): IncomingHeaders => ({
    from: "Jordan <jordan@heb.com>",
    subject: "Re: Your Picker opening",
    autoSubmitted: null,
    precedence: null,
    failedRecipients: null,
    contentType: "text/plain",
    ...o,
  });

  it.each<[Partial<IncomingHeaders>, string]>([
    [{}, "reply"],
    [{ autoSubmitted: "no" }, "reply"],
    [{ failedRecipients: "jordan@heb.com" }, "bounce"],
    [{ from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" }, "bounce"],
    [{ from: "postmaster@heb.com" }, "bounce"],
    [{ contentType: 'multipart/report; report-type=delivery-status; boundary="x"' }, "bounce"],
    [{ autoSubmitted: "auto-replied" }, "auto_reply"],
    [{ precedence: "bulk" }, "auto_reply"],
    [{ subject: "Out of Office: back Monday" }, "auto_reply"],
    [{ subject: "Automatic reply: Picker" }, "auto_reply"],
  ])("classifies %o as %s", (o, kind) => {
    expect(classifyIncoming(h(o))).toBe(kind);
  });

  it("extracts addresses and decides when bounces pause a campaign", () => {
    expect(addressOf("Jordan <Jordan@HEB.com>")).toBe("jordan@heb.com");
    expect(addressOf("jordan@heb.com")).toBe("jordan@heb.com");
    expect(addressOf(null)).toBeNull();
    expect(addressOf("no address")).toBeNull();
    expect(failedRecipient(" Jordan@heb.com, x@y.z")).toBe("jordan@heb.com");
    expect(failedRecipient("none")).toBeNull();
    expect(failedRecipient(null)).toBeNull();
    expect(bounceRateExceeded(19, 5, 0.05, 20)).toBe(false); // too few sent to judge
    expect(bounceRateExceeded(20, 1, 0.05, 20)).toBe(false); // exactly 5%
    expect(bounceRateExceeded(20, 2, 0.05, 20)).toBe(true);
  });
});

describe("TokenCipher", () => {
  const key = Buffer.alloc(32, 1).toString("base64");

  it("round-trips, uses a fresh IV each time, and rejects tampering or the wrong key", () => {
    const c = new TokenCipher(key);
    const a = c.encrypt("1//refresh-token");
    expect(a).toMatch(/^v1\./);
    expect(c.encrypt("1//refresh-token")).not.toBe(a);
    expect(c.decrypt(a)).toBe("1//refresh-token");
    const parts = a.split(".");
    expect(c.decrypt([parts[0], parts[1], parts[2], `${parts[3]}x`].join("."))).toBeNull();
    expect(new TokenCipher(Buffer.alloc(32, 2).toString("base64")).decrypt(a)).toBeNull();
    expect(c.decrypt("v2.a.b.c")).toBeNull();
    expect(c.decrypt("garbage")).toBeNull();
    expect(() => new TokenCipher("c2hvcnQ=")).toThrow(/32 bytes/);
  });
});

describe("FakeMailProvider", () => {
  it("connects without Google, records sends, finds them by Message-ID and serves delivered mail", async () => {
    const f = new FakeMailProvider();
    const url = new URL(
      f.authorizationUrl({ state: "s", loginHint: "b@w.com", redirectUri: "http://app/cb" }),
    );
    expect(url.searchParams.get("code")).toBe("fake:b@w.com");
    const acct = await f.connect("fake:B@W.com");
    expect(acct).toMatchObject({ email: "b@w.com", emailVerified: true });
    expect((await f.connect("other")).email).toBe("unknown@example.com");
    expect((await f.profile(acct.refreshToken)).email).toBe("b@w.com");
    const sent = await f.send(acct.refreshToken, toGmailRaw("Message-ID: <m1@w.com>\r\n\r\nhi"));
    expect(await f.findByMessageIdHeader(acct.refreshToken, "m1@w.com")).toEqual(sent);
    expect(await f.findByMessageIdHeader(acct.refreshToken, "nope")).toBeNull();
    const start = (await f.profile(acct.refreshToken)).historyId;
    const msg = f.deliver({ threadId: sent.threadId, from: "j@heb.com" });
    const page = await f.history(acct.refreshToken, start);
    expect(page).toMatchObject({ expired: false, messageIds: [msg.id] });
    expect(await f.message(acct.refreshToken, msg.id)).toMatchObject({
      threadId: sent.threadId,
      from: "j@heb.com",
    });
    await expect(f.message(acct.refreshToken, "missing")).rejects.toThrow();
    await f.revoke(acct.refreshToken);
    expect(f.revoked).toEqual([acct.refreshToken]);
    f.failNext = new MailProviderError("boom", "auth");
    await expect(f.send(acct.refreshToken, "")).rejects.toThrow("boom");
    expect((await f.send(acct.refreshToken, toGmailRaw("x"))).messageId).toMatch(/^msg-/);
  });
});
