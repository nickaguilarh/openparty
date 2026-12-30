import { Emitter } from './emitter.ts';

export type PeerId = string;

export type TransportProblem = 'relay-failed' | 'connect-failed' | 'room-full' | 'wrong-password';

export interface TransportEvents {
  join: PeerId;
  leave: PeerId;
  /** `from` is verified by the transport, so it can be trusted. */
  message: { from: PeerId; data: unknown };
  stream: { from: PeerId; stream: MediaStream };
  problem: TransportProblem;
  /** What went wrong, in words meant for whoever is looking for the cause. */
  debug: string;
}

/** Connects every member to every other member. */
export abstract class Transport extends Emitter<TransportEvents> {
  abstract readonly selfId: PeerId;
  abstract get peers(): PeerId[];
  /** Sends to everyone when `to` is omitted. */
  abstract send(data: string, to?: PeerId): void;
  abstract share(stream: MediaStream, peer: PeerId): void;
  abstract unshare(stream: MediaStream, peer: PeerId): void;
  abstract connection(peer: PeerId): RTCPeerConnection | undefined;
  /** `true` when the public relays carry this peer, so there is no camera or voice. */
  viaRelays(_peer: PeerId): boolean {
    return false;
  }
  /** `true` when anyone in the room would have found us by now or soon will. */
  get listening(): boolean {
    return false;
  }
  /** What the others should hear if this window closes. */
  setLastWords(_data: string): void {}
  /** Sends the last words at once, where closing would be too late to do it. */
  farewell(): void {}
  /** Disconnects a peer and ignores it from then on. */
  abstract drop(peer: PeerId): void;
  abstract close(): Promise<void>;
  /** How the connections stand right now, one line each. Never holds the invite or password. */
  diagnostics(): string[] {
    return [];
  }
}

export interface NetworkConfig {
  iceServers: RTCIceServer[];
  relayUrls?: string[];
}

/**
 * Public Nostr relays, where two people find each other. Each one carried a real join when picked.
 * Changing all of them at once would cut off people on an older version.
 */
export const DEFAULT_RELAYS = [
  'wss://relay.primal.net',
  'wss://nos.lol',
  'wss://relay.ditto.pub',
  'wss://relay.guggero.org',
  'wss://relay.nostrhub.fr',
];

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
