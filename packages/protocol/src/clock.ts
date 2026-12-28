interface Sample {
  offsetMs: number;
  roundTripMs: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/** Estimates how far the host's clock is ahead of ours. */
export class Clock {
  #samples: Sample[] = [];

  constructor(private readonly maxSamples = 15) {}

  addSample(sentMs: number, hostTimeMs: number, receivedMs: number): void {
    const roundTripMs = receivedMs - sentMs;
    if (roundTripMs < 0 || roundTripMs > 10_000) return;
    this.#samples.push({ offsetMs: hostTimeMs - (sentMs + roundTripMs / 2), roundTripMs });
    if (this.#samples.length > this.maxSamples) this.#samples.shift();
  }

  /** Median of the faster half, because slow replies are the least accurate. */
  get offsetMs(): number {
    if (this.#samples.length === 0) return 0;
    const fastest = [...this.#samples].sort((a, b) => a.roundTripMs - b.roundTripMs);
    return median(fastest.slice(0, Math.ceil(fastest.length / 2)).map((s) => s.offsetMs));
  }

  get ready(): boolean {
    return this.#samples.length >= 3;
  }

  reset(): void {
    this.#samples = [];
  }
}
