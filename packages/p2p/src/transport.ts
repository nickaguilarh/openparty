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
  /** Disconnects a peer and ignores it from then on. */
  abstract drop(peer: PeerId): void;
  abstract close(): Promise<void>;
}

export interface NetworkConfig {
  iceServers: RTCIceServer[];
  relayUrls?: string[];
}

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
