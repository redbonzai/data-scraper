/**
 * Per-host politeness: at most `concurrency` requests in flight per host and at least `delayMs`
 * between request starts. In-process only; the crawler (Phase 3) runs one worker per queue partition.
 */
export class HostScheduler {
  private readonly state = new Map<string, { active: number; nextAt: number; waiters: (() => void)[] }>();

  constructor(
    private readonly concurrency: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async run<T>(host: string, delayMs: number, task: () => Promise<T>): Promise<T> {
    await this.acquire(host);
    const s = this.state.get(host)!;
    const wait = s.nextAt - this.now();
    if (wait > 0) await this.sleep(wait);
    s.nextAt = this.now() + delayMs;
    try {
      return await task();
    } finally {
      this.release(host);
    }
  }

  private acquire(host: string): Promise<void> {
    const s = this.state.get(host) ?? { active: 0, nextAt: 0, waiters: [] };
    this.state.set(host, s);
    if (s.active < this.concurrency) {
      s.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => s.waiters.push(() => resolve()));
  }

  private release(host: string): void {
    const s = this.state.get(host);
    if (!s) return;
    const next = s.waiters.shift();
    if (next) next();
    else s.active--;
  }
}
