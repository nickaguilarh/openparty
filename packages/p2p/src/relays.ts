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
import { DEFAULT_RELAYS, type NetworkConfig, type PeerId, Transport } from './transport.ts';

const APP_ID = 'openparty-v1';

/** A throwaway identity for one party. Keeping it lets a reloaded window reclaim its place. */
export const createIdentity = createUserIdentity;
export const exportIdentity = exportUserIdentity;
export const importIdentity = importUserIdentity;

export class RelayTransport extends Transport {
  readonly selfId: PeerId;
  readonly #room: Room;
  readonly #action: MessageAction<string>;
  readonly #dropped = new Set<PeerId>();
  readonly #joined = new Set<PeerId>();
  #closed = false;

  constructor(
    invite: Pick<RelayInvite, 'room' | 'password'>,
    identity: UserIdentity,
    network: NetworkConfig,
  ) {
    super();
    this.selfId = identity.userId;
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
          urls: network.relayUrls?.length ? network.relayUrls : DEFAULT_RELAYS,
        },
      },
      invite.room,
    );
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
      this.emit('join', userId);
    });
    this.#room.onUserLeave(({ userId }) => {
      if (this.#joined.delete(userId)) this.emit('leave', userId);
    });
    this.#room.onPeerStream((stream, { userId }) => {
      if (this.#joined.has(userId)) this.emit('stream', { from: userId, stream });
    });
    this.#room.onError((error) => {
      this.emit('debug', `${error.code}: ${error.message}`);
      if (error.code === 'relay-failed') this.emit('problem', 'relay-failed');
      if (error.code === 'peer-connect-failed') this.emit('problem', 'connect-failed');
      if (error.code === 'room-full') this.emit('problem', 'room-full');
      if (error.code === 'decrypt-failed') this.emit('problem', 'wrong-password');
    });
  }

  get peers(): PeerId[] {
    return [...this.#joined];
  }

  send(data: string, to?: PeerId): void {
    if (this.#closed) return;
    const target = to ?? this.peers;
    if (target.length === 0) return;
    // A peer can vanish between the check and the send; its `leave` event handles it.
    this.#action.send(data, { target }).catch(() => {});
  }

  share(stream: MediaStream, peer: PeerId): void {
    if (this.#joined.has(peer)) this.#room.addStream(stream, { target: peer }).catch(() => {});
  }

  unshare(stream: MediaStream, peer: PeerId): void {
    if (this.#joined.has(peer)) this.#room.removeStream(stream, { target: peer });
  }

  connection(peer: PeerId): RTCPeerConnection | undefined {
    const entry = Object.values(this.#room.getPeers()).find((info) => info.userId === peer);
    return entry?.connection ?? undefined;
  }

  drop(peer: PeerId): void {
    this.#dropped.add(peer);
    this.#disconnect(peer);
    if (this.#joined.delete(peer)) this.emit('leave', peer);
  }

  /** `true` while at least one relay is reachable. */
  get online(): boolean {
    return Object.values(getRelaySockets()).some((socket) => socket.readyState === 1);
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
    ];
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.clearHandlers();
    await this.#room.leave();
  }

  #disconnect(peer: PeerId): void {
    this.connection(peer)?.close();
  }
}
