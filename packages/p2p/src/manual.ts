import { MAX_PEERS, MAX_PROFILE_BYTES, type ManualCode, randomToken } from '@openparty/protocol';
import { z } from 'zod';
import { type NetworkConfig, type PeerId, Transport } from './transport.ts';

const ICE_TIMEOUT_MS = 4000;
const INTRODUCTION_TIMEOUT_MS = 20_000;
const LOST_CONNECTION_MS = 12_000;

const signalSchema = z.union([
  z.object({ sdp: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(200_000) }) }),
  z.object({
    ice: z.object({
      candidate: z.string().max(2000),
      sdpMid: z.string().max(64).nullish(),
      sdpMLineIndex: z.number().int().min(0).max(1000).nullish(),
    }),
  }),
]);
type Signal = z.infer<typeof signalSchema>;

/** Internal frames. App messages travel inside `app` frames. */
const frameSchema = z.discriminatedUnion('k', [
  z.object({ k: z.literal('app'), d: z.string().max(MAX_PROFILE_BYTES) }),
  z.object({ k: z.literal('signal'), s: signalSchema }),
  /** A member passing connection details between two people who are not connected yet. */
  z.object({ k: z.literal('relay'), peer: z.string().max(128), s: signalSchema }),
  z.object({ k: z.literal('peers'), ids: z.array(z.string().max(128)).max(MAX_PEERS) }),
]);
type Frame = z.infer<typeof frameSchema>;

const MAX_FRAME_CHARS = 256 * 1024;

/** One WebRTC connection, using the standard "perfect negotiation" pattern. */
class Link {
  readonly pc: RTCPeerConnection;
  readonly channel: RTCDataChannel;
  readonly #senders = new Map<MediaStream, RTCRtpSender[]>();
  #makingOffer = false;
  #ignoreOffer = false;
  #negotiated = false;
  #closed = false;
  #lostTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly peer: PeerId,
    private readonly polite: boolean,
    network: NetworkConfig,
    private readonly events: {
      signal: (signal: Signal) => void;
      frame: (data: unknown) => void;
      open: () => void;
      close: () => void;
      stream: (stream: MediaStream) => void;
    },
  ) {
    this.pc = new RTCPeerConnection({ iceServers: network.iceServers });
    this.channel = this.pc.createDataChannel('party', { negotiated: true, id: 0 });
    this.channel.onmessage = ({ data }) => events.frame(data);
    this.channel.onopen = () => {
      this.#negotiated = true;
      events.open();
    };
    this.channel.onclose = () => this.close();
    this.pc.ontrack = ({ streams }) => {
      if (streams[0]) events.stream(streams[0]);
    };
    this.pc.onconnectionstatechange = () => {
      clearTimeout(this.#lostTimer);
      if (this.pc.connectionState === 'failed') this.close();
      if (this.pc.connectionState === 'disconnected') {
        this.#lostTimer = setTimeout(() => this.close(), LOST_CONNECTION_MS);
      }
    };
  }

  /** From here on, changes such as adding a camera renegotiate automatically. */
  enableNegotiation(): void {
    this.#negotiated = true;
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.events.signal({ ice: candidate.toJSON() as { candidate: string } });
    };
    this.pc.onnegotiationneeded = () => void this.offer();
  }

  async offer(): Promise<void> {
    if (!this.#negotiated || this.#closed) return;
    try {
      this.#makingOffer = true;
      await this.pc.setLocalDescription();
      this.#sendDescription();
    } catch {
      // The connection closed while the offer was being prepared.
    } finally {
      this.#makingOffer = false;
    }
  }

  async receive(signal: Signal): Promise<void> {
    try {
      if ('sdp' in signal) {
        const collision =
          signal.sdp.type === 'offer' && (this.#makingOffer || this.pc.signalingState !== 'stable');
        this.#ignoreOffer = !this.polite && collision;
        if (this.#ignoreOffer) return;
        await this.pc.setRemoteDescription(signal.sdp);
        if (signal.sdp.type === 'offer') {
          await this.pc.setLocalDescription();
          this.#sendDescription();
        }
      } else {
        await this.pc.addIceCandidate(signal.ice);
      }
    } catch (error) {
      if (!this.#ignoreOffer && !this.#closed) console.warn('[OpenParty] Bad signal', error);
    }
  }

  send(frame: Frame): void {
    if (this.channel.readyState === 'open') this.channel.send(JSON.stringify(frame));
  }

  share(stream: MediaStream): void {
    if (this.#senders.has(stream)) return;
    this.#senders.set(
      stream,
      stream.getTracks().map((track) => this.pc.addTrack(track, stream)),
    );
  }

  unshare(stream: MediaStream): void {
    for (const sender of this.#senders.get(stream) ?? []) {
      if (!this.#closed) this.pc.removeTrack(sender);
    }
    this.#senders.delete(stream);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#lostTimer);
    this.pc.close();
    this.events.close();
  }

  #sendDescription(): void {
    const description = this.pc.localDescription;
    if (description && (description.type === 'offer' || description.type === 'answer')) {
      this.events.signal({ sdp: { type: description.type, sdp: description.sdp } });
    }
  }
}

/** Manual codes must contain every network address, because nothing can be sent later. */
function gatheringComplete(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ICE_TIMEOUT_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      resolve();
    });
  });
}

export class ManualTransport extends Transport {
  readonly selfId: PeerId = randomToken();
  readonly #links = new Map<PeerId, Link>();
  readonly #open = new Set<PeerId>();
  /** Offers waiting for the guest's answer, by code ID. Each is used once. */
  readonly #pending = new Map<string, { attach: (peer: PeerId) => Link; link: Link }>();
  readonly #dropped = new Set<PeerId>();
  /** Who passes signals to a peer we are not connected to yet. */
  readonly #introducers = new Map<PeerId, PeerId>();
  #closed = false;

  constructor(private readonly network: NetworkConfig) {
    super();
  }

  get peers(): PeerId[] {
    return [...this.#open];
  }

  /** Host, step 1: a code for one guest. */
  async createOffer(): Promise<ManualCode> {
    const codeId = randomToken();
    let peer: PeerId = codeId;
    const link = this.#createLink(() => peer, false);
    this.#pending.set(codeId, {
      link,
      attach: (id) => {
        peer = id;
        return link;
      },
    });
    await link.pc.setLocalDescription();
    await gatheringComplete(link.pc);
    return { kind: 'offer', codeId, from: this.selfId, sdp: link.pc.localDescription?.sdp ?? '' };
  }

  /** Guest, step 2: turns the host's code into a reply code. */
  async acceptOffer(offer: ManualCode): Promise<ManualCode> {
    if (offer.kind !== 'offer' || offer.from === this.selfId) throw new Error('invalid-code');
    if (this.#links.has(offer.from)) throw new Error('code-already-used');
    const link = this.#createLink(() => offer.from, true);
    this.#links.set(offer.from, link);
    await link.pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    await link.pc.setLocalDescription();
    await gatheringComplete(link.pc);
    return {
      kind: 'answer',
      codeId: offer.codeId,
      from: this.selfId,
      sdp: link.pc.localDescription?.sdp ?? '',
    };
  }

  /** Host, step 3: finishes the connection. */
  async acceptAnswer(answer: ManualCode): Promise<void> {
    const pending = this.#pending.get(answer.codeId);
    if (answer.kind !== 'answer' || !pending) throw new Error('code-already-used');
    if (this.#open.size >= MAX_PEERS - 1) throw new Error('room-full');
    if (this.#links.has(answer.from) || answer.from === this.selfId) {
      throw new Error('invalid-code');
    }
    this.#pending.delete(answer.codeId);
    this.#links.set(answer.from, pending.attach(answer.from));
    await pending.link.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
  }

  send(data: string, to?: PeerId): void {
    for (const peer of to ? [to] : this.#open) {
      if (this.#open.has(peer)) this.#links.get(peer)?.send({ k: 'app', d: data });
    }
  }

  share(stream: MediaStream, peer: PeerId): void {
    if (this.#open.has(peer)) this.#links.get(peer)?.share(stream);
  }

  unshare(stream: MediaStream, peer: PeerId): void {
    this.#links.get(peer)?.unshare(stream);
  }

  override diagnostics(): string[] {
    return this.peers.map((peer) => {
      const connection = this.connection(peer);
      return `peer: ${connection?.connectionState}, ICE ${connection?.iceConnectionState}`;
    });
  }

  connection(peer: PeerId): RTCPeerConnection | undefined {
    return this.#links.get(peer)?.pc;
  }

  drop(peer: PeerId): void {
    this.#dropped.add(peer);
    this.#links.get(peer)?.close();
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.clearHandlers();
    for (const { link } of this.#pending.values()) link.close();
    for (const link of [...this.#links.values()]) link.close();
    this.#pending.clear();
  }

  #createLink(peer: () => PeerId, polite: boolean): Link {
    const link: Link = new Link(peer(), polite, this.network, {
      signal: (signal) => this.#sendSignal(peer(), signal),
      frame: (data) => this.#onFrame(peer(), data),
      open: () => this.#onOpen(peer(), link),
      close: () => this.#onClose(peer(), link),
      stream: (stream) => this.emit('stream', { from: peer(), stream }),
    });
    return link;
  }

  #sendSignal(peer: PeerId, signal: Signal): void {
    if (this.#open.has(peer)) {
      this.#links.get(peer)?.send({ k: 'signal', s: signal });
      return;
    }
    const introducer = this.#introducers.get(peer);
    if (introducer) this.#links.get(introducer)?.send({ k: 'relay', peer, s: signal });
  }

  #onOpen(peer: PeerId, link: Link): void {
    if (this.#closed || this.#dropped.has(peer)) {
      link.close();
      return;
    }
    const known = [...this.#open];
    this.#open.add(peer);
    this.#introducers.delete(peer);
    link.enableNegotiation();
    // Only the person who accepted a code introduces the newcomer to everyone else.
    if (known.length > 0) link.send({ k: 'peers', ids: known });
    this.emit('join', peer);
  }

  #onClose(peer: PeerId, link: Link): void {
    if (this.#links.get(peer) === link) this.#links.delete(peer);
    this.#introducers.delete(peer);
    if (this.#open.delete(peer)) this.emit('leave', peer);
    else if (!this.#closed && !this.#dropped.has(peer)) this.emit('problem', 'connect-failed');
  }

  #onFrame(from: PeerId, data: unknown): void {
    if (typeof data !== 'string' || data.length > MAX_FRAME_CHARS || !this.#open.has(from)) return;
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = frameSchema.safeParse(json);
    if (!parsed.success) return;
    const frame = parsed.data;
    if (frame.k === 'app') this.emit('message', { from, data: frame.d });
    if (frame.k === 'signal') void this.#links.get(from)?.receive(frame.s);
    if (frame.k === 'peers') this.#connectTo(frame.ids, from);
    if (frame.k === 'relay') this.#onRelay(from, frame.peer, frame.s);
  }

  /** `peer` is the destination when we are the go-between, otherwise the original sender. */
  #onRelay(from: PeerId, peer: PeerId, signal: Signal): void {
    if (this.#dropped.has(peer) || peer === this.selfId || peer === from) return;
    if (this.#open.has(peer)) {
      this.#links.get(peer)?.send({ k: 'relay', peer: from, s: signal });
      return;
    }
    let link = this.#links.get(peer);
    if (!link) {
      if (!('sdp' in signal) || signal.sdp.type !== 'offer') return;
      if (this.#links.size >= MAX_PEERS - 1) return;
      link = this.#introduce(peer, from, true);
    }
    void link.receive(signal);
  }

  #connectTo(ids: PeerId[], introducer: PeerId): void {
    for (const id of ids) {
      if (id === this.selfId || this.#links.has(id) || this.#dropped.has(id)) continue;
      if (this.#links.size >= MAX_PEERS - 1) return;
      void this.#introduce(id, introducer, false).offer();
    }
  }

  #introduce(peer: PeerId, introducer: PeerId, polite: boolean): Link {
    this.#introducers.set(peer, introducer);
    const link = this.#createLink(() => peer, polite);
    this.#links.set(peer, link);
    link.enableNegotiation();
    setTimeout(() => {
      if (!this.#open.has(peer)) link.close();
    }, INTRODUCTION_TIMEOUT_MS);
    return link;
  }
}
