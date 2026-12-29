import type { PeerId, Transport } from './transport.ts';

/** How the connection to one person is doing, from the browser's own statistics. */
export interface Link {
  /** There and back. */
  rttMs: number;
  /** The worse of the two directions, from 0 to 1. */
  loss: number;
  /** Height of the video arriving from them; missing while none does. */
  height?: number;
}

export type LinkLevel = 'good' | 'fair' | 'poor';

export function linkLevel({ rttMs, loss }: Pick<Link, 'rttMs' | 'loss'>): LinkLevel {
  if (rttMs < 150 && loss < 0.02) return 'good';
  return rttMs <= 300 && loss <= 0.08 ? 'fair' : 'poor';
}

/** Running totals, kept to tell what happened since the last reading. */
export interface LinkTotals {
  lost: number;
  received: number;
  frames: number;
}

// The parts of the reports used here. Which ones carry which differs between browsers.
interface Report {
  id: string;
  type: string;
  kind?: string;
  state?: string;
  nominated?: boolean;
  selectedCandidatePairId?: string;
  currentRoundTripTime?: number;
  fractionLost?: number;
  packetsLost?: number;
  packetsReceived?: number;
  framesDecoded?: number;
  frameHeight?: number;
}

/** `link` is missing until the browser has timed the connection. */
export function readLink(
  reports: Iterable<unknown>,
  before?: LinkTotals,
): { link?: Link; totals: LinkTotals } {
  const all = [...reports] as Report[];
  const selected = all.find(({ type }) => type === 'transport')?.selectedCandidatePairId;
  const pair = all.find((report) =>
    selected
      ? report.id === selected
      : report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded',
  );
  const totals = { lost: 0, received: 0, frames: 0 };
  let loss = 0;
  let height: number | undefined;
  for (const report of all) {
    if (report.type === 'remote-inbound-rtp') loss = Math.max(loss, report.fractionLost ?? 0);
    if (report.type !== 'inbound-rtp') continue;
    totals.lost += report.packetsLost ?? 0;
    totals.received += report.packetsReceived ?? 0;
    if (report.kind !== 'video') continue;
    totals.frames += report.framesDecoded ?? 0;
    height = report.frameHeight;
  }
  if (before) {
    const lost = Math.max(0, totals.lost - before.lost);
    const expected = lost + Math.max(0, totals.received - before.received);
    if (expected) loss = Math.max(loss, lost / expected);
    // A picture that stopped arriving still reports its last size.
    if (totals.frames <= before.frames) height = undefined;
  }
  const seconds = pair?.currentRoundTripTime;
  if (seconds === undefined) return { totals };
  const link = { rttMs: Math.round(seconds * 1000), loss, ...(height ? { height } : {}) };
  return { link, totals };
}

/** Reads how each connection is doing. Call it every few seconds. */
export class LinkMonitor {
  #totals = new Map<PeerId, LinkTotals>();

  async read(transport: Transport, peers: readonly PeerId[]): Promise<Map<PeerId, Link>> {
    const links = new Map<PeerId, Link>();
    for (const peer of peers) {
      const connection = transport.connection(peer);
      if (!connection) continue;
      try {
        const reports = (await connection.getStats()).values();
        const { link, totals } = readLink(reports, this.#totals.get(peer));
        this.#totals.set(peer, totals);
        if (link) links.set(peer, link);
      } catch {
        // The connection closed during the reading.
      }
    }
    return links;
  }
}
