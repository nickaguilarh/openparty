import type { RelayInvite } from '@openparty/protocol';
import { MAX_PEERS, MAX_PROFILE_BYTES } from '@openparty/protocol';
import {
  createUserIdentity,
  exportUserIdentity,
  getRelaySockets,
  importUserIdentity,
  joinRoom,
  type MessageAction,
  type Room,
  type UserIdentity,
} from '@trystero-p2p/nostr';
import { RelayChannel } from './relay-channel.ts';
import { DEFAULT_RELAYS, type NetworkConfig, type PeerId, Transport } from './transport.ts';

const APP_ID = 'openparty-v1';
/** How long direct connections get, alone, before the relays are tried as well. */
const FALLBACK_AFTER_MS = 8000;
/** How long the relays get before a failed connection is reported. */
const PROBLEM_AFTER_MS = 8000;

/** A throwaway identity for one party. Keeping it lets a reloaded window reclaim its place. */
export const createIdentity = createUserIdentity;
export const exportIdentity = exportUserIdentity;
export const importIdentity = importUserIdentity;

export class RelayTransport extends Transport {
  readonly selfId: PeerId;
  readonly #room: Room;
  readonly #action: MessageAction<string>;
  readonly #channel: RelayChannel;
  readonly #dropped = new Set<PeerId>();
  /** Reached directly or through a TURN server. */
  readonly #joined = new Set<PeerId>();
  /** Everyone the party knows about, by either route. */
  readonly #present = new Set<PeerId>();
  /** What each person should be receiving, for when a direct connection to them appears. */
  readonly #streams = new Map<PeerId, Set<MediaStream>>();
  readonly #fallback: ReturnType<typeof setTimeout>;
  #report: ReturnType<typeof setTimeout> | undefined;
  /** Someone is here whom we could not reach by any route so far. */
  #unreached = false;
  #closed = false;

  constructor(
    invite: Pick<RelayInvite, 'room' | 'password'>,
    identity: UserIdentity,
    network: NetworkConfig,
  ) {
    super();
    this.selfId = identity.userId;
    const relayUrls = network.relayUrls?.length ? network.relayUrls : DEFAULT_RELAYS;
    this.#room = joinRoom(
      {
        appId: APP_ID,
        password: invite.password,
        identity,
        maxUsers: MAX_PEERS,
        maxReceiveBytes: MAX_PROFILE_BYTES * 2,
        rtcConfig: { iceServers: network.iceServers },
        relayConfig: {
          warnOnRelayFailure: false,
          urls: relayUrls,
        },
      },
      invite.room,
    );
    this.#channel = new RelayChannel({
      room: invite.room,
      password: invite.password,
      identity,
      relayUrls,
      isDirect: (peer) => this.#joined.has(peer),
      onJoin: (peer) => {
        this.#unreached = false;
        this.emit('debug', 'no direct route to someone, using the relays: no camera or voice');
        this.#appear(peer);
      },
      onLeave: (peer) => this.#disappear(peer),
      onData: (from, data) => this.emit('message', { from, data }),
    });
    // Even with company, as the one still missing may be the host. Those reached do not answer.
    this.#fallback = setTimeout(() => this.#channel.seek(), FALLBACK_AFTER_MS);
    this.#action = this.#room.makeAction<string>('party');
    this.#action.onMessage((data, { userId }) => {
      if (this.#joined.has(userId)) this.emit('message', { from: userId, data });
    });
    this.#room.onUserJoin(({ userId }) => {
      if (this.#dropped.has(userId)) {
        this.#disconnect(userId);
        return;
      }
      this.#joined.add(userId);
      this.#channel.forget(userId);
      for (const stream of this.#streams.get(userId) ?? []) this.#addStream(stream, userId);
      this.#appear(userId);
    });
    this.#room.onUserLeave(({ userId }) => {
      if (this.#joined.delete(userId)) this.#disappear(userId);
    });
    this.#room.onPeerStream((stream, { userId }) => {
      if (this.#joined.has(userId)) this.emit('stream', { from: userId, stream });
    });
    this.#room.onError((error) => {
      this.emit('debug', `${error.code}: ${error.message}`);
      if (error.code === 'relay-failed') this.emit('problem', 'relay-failed');
      if (error.code === 'peer-connect-failed') this.#fallBack();
      if (error.code === 'room-full') this.emit('problem', 'room-full');
      if (error.code === 'decrypt-failed') this.emit('problem', 'wrong-password');
    });
  }

  get peers(): PeerId[] {
    return [...this.#present];
  }

  send(data: string, to?: PeerId): void {
    if (this.#closed) return;
    const targets = to ? [to] : this.peers;
    const direct = targets.filter((peer) => this.#joined.has(peer));
    const relayed = targets.filter((peer) => !this.#joined.has(peer));
    if (relayed.length) this.#channel.send(data, relayed);
    // A peer can vanish between the check and the send; its `leave` event handles it.
    if (direct.length) this.#action.send(data, { target: direct }).catch(() => {});
  }

  share(stream: MediaStream, peer: PeerId): void {
    const streams = this.#streams.get(peer) ?? new Set();
    this.#streams.set(peer, streams.add(stream));
    if (this.#joined.has(peer)) this.#addStream(stream, peer);
  }

  unshare(stream: MediaStream, peer: PeerId): void {
    this.#streams.get(peer)?.delete(stream);
    if (this.#joined.has(peer)) this.#room.removeStream(stream, { target: peer });
  }

  connection(peer: PeerId): RTCPeerConnection | undefined {
    const entry = Object.values(this.#room.getPeers()).find((info) => info.userId === peer);
    return entry?.connection ?? undefined;
  }

  override setLastWords(data: string): void {
    this.#channel.setLastWords(data);
  }

  override farewell(): void {
    this.#channel.farewell();
  }

  override viaRelays(peer: PeerId): boolean {
    return !this.#joined.has(peer) && this.#channel.has(peer);
  }

  drop(peer: PeerId): void {
    this.#dropped.add(peer);
    this.#channel.drop(peer);
    this.#disconnect(peer);
    this.#joined.delete(peer);
    this.#disappear(peer);
  }

  /** `true` while at least one relay is reachable. */
  get online(): boolean {
    return Object.values(getRelaySockets()).some((socket) => socket.readyState === 1);
  }

  override get listening(): boolean {
    return this.online && !this.#unreached;
  }

  override diagnostics(): string[] {
    const states = ['connecting', 'open', 'closing', 'closed'];
    return [
      ...Object.entries(getRelaySockets()).map(
        ([url, socket]) => `relay ${url}: ${states[socket.readyState]}`,
      ),
      ...Object.values(this.#room.getPeers()).map(
        ({ connection }) =>
          `peer: ${connection?.connectionState}, ICE ${connection?.iceConnectionState}`,
      ),
      ...this.#channel.peers.map(() => 'peer: through the relays'),
    ];
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#fallback);
    clearTimeout(this.#report);
    this.clearHandlers();
    await Promise.all([this.#channel.close(), this.#room.leave()]);
  }

  /** Tries the relays, and only reports the failure if they do not help either. */
  #fallBack(): void {
    this.#unreached = true;
    this.#channel.seek();
    clearTimeout(this.#report);
    this.#report = setTimeout(() => {
      if (this.#channel.peers.length === 0) this.emit('problem', 'connect-failed');
    }, PROBLEM_AFTER_MS);
  }

  #appear(peer: PeerId): void {
    if (this.#present.has(peer)) return;
    if (this.#present.size >= MAX_PEERS - 1) {
      this.#channel.forget(peer);
      return;
    }
    this.#present.add(peer);
    this.emit('join', peer);
  }

  #disappear(peer: PeerId): void {
    if (!this.#present.delete(peer)) return;
    this.#streams.delete(peer);
    this.emit('leave', peer);
  }

  #addStream(stream: MediaStream, peer: PeerId): void {
    this.#room.addStream(stream, { target: peer }).catch(() => {});
  }

  #disconnect(peer: PeerId): void {
    this.connection(peer)?.close();
  }
}
