/** Token bucket: `perSecond` on average, with bursts up to `burst`. */
export class RateLimiter {
  #tokens: number;
  #updatedMs: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly now: () => number = Date.now,
  ) {
    this.#tokens = burst;
    this.#updatedMs = now();
  }

  take(): boolean {
    const now = this.now();
    const elapsed = Math.max(0, now - this.#updatedMs) / 1000;
    this.#tokens = Math.min(this.burst, this.#tokens + elapsed * this.perSecond);
    this.#updatedMs = now;
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}
