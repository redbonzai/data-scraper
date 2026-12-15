import { Injectable, Logger } from "@nestjs/common";
import { lookup as dnsLookup } from "node:dns/promises";
import robotsParser from "robots-parser";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { HostScheduler } from "./host-scheduler.js";
import { isNonPublicIp } from "./ip-guard.js";

export type FetchOutcome =
  | {
      kind: "ok";
      url: string;
      finalUrl: string;
      status: number;
      contentType: string | null;
      body: string;
      bytes: number;
    }
  | { kind: "blocked_robots"; url: string }
  | { kind: "blocked_unsafe"; url: string; reason: string }
  | { kind: "http_error"; url: string; status: number }
  | { kind: "too_large"; url: string; bytes: number }
  | { kind: "network_error"; url: string; message: string };

/** I/O seams so the service is unit-testable without the network. */
export interface FetchTransport {
  fetch(url: string, init: RequestInit): Promise<Response>;
  lookup(host: string): Promise<{ address: string }[]>;
  now(): number;
}

export const defaultTransport: FetchTransport = {
  fetch: (url, init) => fetch(url, init),
  lookup: (host) => dnsLookup(host, { all: true }),
  now: () => Date.now(),
};

interface RobotsEntry {
  robots: ReturnType<typeof robotsParser> | null;
  /** ok = parsed; missing = 4xx (no rules, allow all); unreachable = 5xx/network (treated as disallow all). */
  state: "ok" | "missing" | "unreachable";
  /** Why robots.txt was unreachable: the server answered 5xx, or the host could not be reached at all. */
  failure: "server_error" | "network" | null;
  fetchedAt: number;
}

export type RobotsDecision = "allowed" | "partially_disallowed" | "disallowed" | "unknown";

export interface RobotsStatus {
  decision: RobotsDecision;
  crawlDelaySeconds: number | null;
  /** Set when decision is "unknown". "network" usually means the site itself is down or does not exist. */
  failure: "server_error" | "network" | "dns" | "unsafe" | "invalid_url" | null;
}

const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_REDIRECTS = 5;

/**
 * Polite HTTP client for crawling (Decision 0005): honors robots.txt and Crawl-delay, identifies itself,
 * limits per-host concurrency and rate, refuses non-public addresses (SSRF), caps response size, re-checks
 * every redirect hop.
 */
@Injectable()
export class PoliteFetchService {
  private readonly logger = new Logger(PoliteFetchService.name);
  private readonly robotsCache = new Map<string, RobotsEntry>();
  private readonly scheduler: HostScheduler;

  constructor(
    private readonly providers: ProvidersConfigService,
    private readonly transport: FetchTransport = defaultTransport,
    scheduler?: HostScheduler,
  ) {
    this.scheduler =
      scheduler ?? new HostScheduler(providers.config.crawler.per_domain_concurrency, () => transport.now());
  }

  private get crawler() {
    return this.providers.config.crawler;
  }

  async get(rawUrl: string): Promise<FetchOutcome> {
    let url = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = safeUrl(url);
      if (!parsed) return { kind: "blocked_unsafe", url, reason: "invalid or non-http(s) URL" };
      const unsafe = await this.unsafeReason(parsed.hostname);
      if (unsafe) return { kind: "blocked_unsafe", url, reason: unsafe };
      const robots = await this.robotsFor(parsed);
      if (robots && robots.isAllowed(url, this.crawler.user_agent) === false)
        return { kind: "blocked_robots", url };
      const delay = Math.max(
        this.crawler.min_delay_ms,
        (robots?.getCrawlDelay(this.crawler.user_agent) ?? 0) * 1000,
      );

      const res = await this.scheduler.run(parsed.host, delay, () => this.request(url));
      if ("kind" in res) return res;
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return { kind: "http_error", url, status: res.status };
        url = new URL(location, url).toString();
        continue;
      }
      if (res.status >= 400) return { kind: "http_error", url, status: res.status };
      const read = await readCapped(res, this.crawler.max_response_bytes);
      if (read.tooLarge) return { kind: "too_large", url, bytes: read.bytes };
      return {
        kind: "ok",
        url: rawUrl,
        finalUrl: url,
        status: res.status,
        contentType: res.headers.get("content-type"),
        body: read.text,
        bytes: read.bytes,
      };
    }
    return { kind: "network_error", url, message: "too many redirects" };
  }

  /** Whether robots.txt allows the URL for our user agent (unknown robots = allowed, per RFC 9309 on 4xx). */
  async isAllowed(rawUrl: string): Promise<boolean> {
    const parsed = safeUrl(rawUrl);
    if (!parsed) return false;
    const robots = await this.robotsFor(parsed);
    return robots ? robots.isAllowed(rawUrl, this.crawler.user_agent) !== false : true;
  }

  /** Sitemaps named in the site's robots.txt (empty when there are none or it can't be read). */
  async sitemaps(rawUrl: string): Promise<string[]> {
    const parsed = safeUrl(rawUrl);
    if (!parsed || (await this.unsafeReason(parsed.hostname))) return [];
    return (await this.robotsFor(parsed))?.getSitemaps() ?? [];
  }

  /**
   * Summarizes a site's robots.txt for our user agent: disallowed if the home page is blocked, partially
   * disallowed if any probe path is blocked, unknown if robots.txt could not be fetched (treated as blocked).
   */
  async robotsStatus(homeUrl: string, probePaths: readonly string[] = []): Promise<RobotsStatus> {
    const parsed = safeUrl(homeUrl);
    if (!parsed) return { decision: "unknown", crawlDelaySeconds: null, failure: "invalid_url" };
    const unsafe = await this.unsafeReason(parsed.hostname);
    if (unsafe)
      return {
        decision: "unknown",
        crawlDelaySeconds: null,
        failure: unsafe === "host does not resolve" ? "dns" : "unsafe",
      };
    await this.robotsFor(parsed);
    const entry = this.robotsCache.get(parsed.origin);
    if (!entry || entry.state === "unreachable")
      return { decision: "unknown", crawlDelaySeconds: null, failure: entry?.failure ?? "network" };
    const robots = entry.robots;
    if (!robots) return { decision: "allowed", crawlDelaySeconds: null, failure: null };
    const ua = this.crawler.user_agent;
    const delay = robots.getCrawlDelay(ua) ?? null;
    if (robots.isAllowed(`${parsed.origin}/`, ua) === false)
      return { decision: "disallowed", crawlDelaySeconds: delay, failure: null };
    const partial = probePaths.some(
      (p) => robots.isAllowed(new URL(p, parsed.origin).toString(), ua) === false,
    );
    return {
      decision: partial ? "partially_disallowed" : "allowed",
      crawlDelaySeconds: delay,
      failure: null,
    };
  }

  private async request(url: string): Promise<Response | FetchOutcome> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.crawler.page_timeout_ms);
    try {
      return await this.transport.fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": this.crawler.user_agent,
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        },
      });
    } catch (err) {
      return { kind: "network_error", url, message: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  private async robotsFor(u: URL): Promise<ReturnType<typeof robotsParser> | null> {
    const origin = u.origin;
    const cached = this.robotsCache.get(origin);
    if (cached && this.transport.now() - cached.fetchedAt < ROBOTS_TTL_MS) return cached.robots;
    const robotsUrl = `${origin}/robots.txt`;
    let robots: ReturnType<typeof robotsParser> | null = null;
    let state: RobotsEntry["state"] = "missing";
    let failure: RobotsEntry["failure"] = null;
    // RFC 9309 §2.3.1.2: follow up to five redirects (http→https, bare→www), re-checking each target host.
    let target = robotsUrl;
    let res: Response | FetchOutcome = { kind: "network_error", url: target, message: "too many redirects" };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const t = safeUrl(target);
      if (!t || (await this.unsafeReason(t.hostname))) {
        res = { kind: "blocked_unsafe", url: target, reason: "unsafe robots.txt redirect" };
        break;
      }
      res = await this.scheduler.run(t.host, this.crawler.min_delay_ms, () => this.request(target));
      if ("kind" in res || res.status < 300 || res.status >= 400) break;
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) break;
      target = new URL(location, target).toString();
      res = { kind: "network_error", url: target, message: "too many redirects" };
    }
    if (!("kind" in res)) {
      if (res.status >= 200 && res.status < 300) {
        const read = await readCapped(res, 500_000);
        robots = robotsParser(robotsUrl, read.text);
        state = "ok";
      } else if (res.status >= 500) {
        // RFC 9309 §2.3.1.4: server errors mean "assume complete disallow" until it can be fetched.
        robots = robotsParser(robotsUrl, "User-agent: *\nDisallow: /");
        state = "unreachable";
        failure = "server_error";
      } else {
        await res.body?.cancel();
      }
    } else {
      this.logger.debug(`robots.txt unavailable for ${origin}: ${res.kind}`);
      robots = robotsParser(robotsUrl, "User-agent: *\nDisallow: /");
      state = "unreachable";
      failure = "network";
    }
    // Don't cache a network failure: the next attempt (a retry) should try again.
    if (failure !== "network")
      this.robotsCache.set(origin, { robots, state, failure, fetchedAt: this.transport.now() });
    return robots;
  }

  private async unsafeReason(hostname: string): Promise<string | null> {
    const host = hostname.replace(/^\[|\]$/g, "");
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal"))
      return "local host name";
    try {
      const addrs = await this.transport.lookup(host);
      if (addrs.length === 0) return "host does not resolve";
      const bad = addrs.find((a) => isNonPublicIp(a.address));
      return bad ? `non-public address ${bad.address}` : null;
    } catch {
      return "host does not resolve";
    }
  }
}

function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

async function readCapped(
  res: Response,
  max: number,
): Promise<{ text: string; bytes: number; tooLarge: boolean }> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > max) {
    await res.body?.cancel();
    return { text: "", bytes: declared, tooLarge: true };
  }
  if (!res.body) return { text: "", bytes: 0, tooLarge: false };
  const reader = res.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > max) {
      await reader.cancel();
      return { text: "", bytes, tooLarge: true };
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), bytes, tooLarge: false };
}
