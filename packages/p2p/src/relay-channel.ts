/**
 * The last resort when browsers cannot reach each other: messages travel through the public
 * relays. It carries playback and chat, never camera or voice. Each message is encrypted with
 * the party password and signed with the sender's identity, so relays cannot read it and
 * nobody can speak for someone else.
 */
import { schnorr } from '@noble/secp256k1';
import { MAX_PEERS, MAX_PROFILE_BYTES, randomToken } from '@openparty/protocol';
import type { UserIdentity } from '@trystero-p2p/nostr';
import { z } from 'zod';
import type { PeerId } from './transport.ts';

const HELLO_EVERY_MS = 3000;
const HELLO_TRIES = 5;
const ALIVE_EVERY_MS = 10_000;
/** Generous, because browsers slow down the timers of a hidden window. */
const SILENCE_MS = 90_000;
const RECONNECT_MS = 2000;
const MAX_RECONNECT_MS = 30_000;
const MAX_CONTENT_CHARS = MAX_PROFILE_BYTES * 3;
const MAX_REMEMBERED = 2000;

const coordinate = z.string().regex(/^[\w-]{43}$/);
const envelopeSchema = z.tuple([coordinate, coordinate, z.string().max(200), z.string()]);
const session = z.string().min(16).max(64);
const bodySchema = z.object({
  t: z.enum(['hello', 'welcome', 'alive', 'data', 'bye']),
  s: session,
  n: z.number().int().nonnegative(),
  /** The sessions this is meant for, so an old recording of a message is worth nothing. */
  to: z.record(z.string(), session).optional(),
  d: z.string().optional(),
});
type Body = z.infer<typeof bodySchema>;

const text = new TextEncoder();
const sha256 = async (value: string): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value)));
const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const fromBase64 = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value), (character) => character.charCodeAt(0));

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** The ID Trystero gives a public key, so someone is the same person on both routes. */
export async function userIdOf(x: string, y: string): Promise<PeerId> {
  let value = 0n;
  for (const byte of await sha256(`trystero:uid:v1:${x}.${y}`))
    value = (value << 8n) | BigInt(byte);
  value %= 62n ** 22n;
  let id = '';
  for (let i = 0; i < 22; i++) {
    id = BASE62[Number(value % 62n)] + id;
    value /= 62n;
  }
  return id;
}

export interface RelayChannelOptions {
  room: string;
  password: string;
  identity: UserIdentity;
  relayUrls: string[];
  /** `true` for someone already reached directly, who needs nothing from this channel. */
  isDirect: (peer: PeerId) => boolean;
  onJoin: (peer: PeerId) => void;
  onLeave: (peer: PeerId) => void;
  onData: (peer: PeerId, data: string) => void;
}

interface Member {
  session: string;
  heardAt: number;
}

export class RelayChannel {
  readonly #session = randomToken();
  readonly #signer = schnorr.keygen();
  readonly #members = new Map<PeerId, Member>();
  readonly #dropped = new Set<PeerId>();
  readonly #seen = new Set<string>();
  /** Sessions that said goodbye. Whatever of theirs arrives late must not bring them back. */
  readonly #departed = new Set<string>();
  readonly #sockets = new Map<string, WebSocket>();
  readonly #retries = new Set<ReturnType<typeof setTimeout>>();
  readonly #keys: Promise<{ topic: string; kind: number; secret: CryptoKey }>;
  /** Signing takes a while, and messages must leave and arrive in order. */
  #outbox: Promise<void> = Promise.resolve();
  #inbox: Promise<void> = Promise.resolve();
  #hello: ReturnType<typeof setInterval> | undefined;
  readonly #alive: ReturnType<typeof setInterval>;
  #sent = 0;
  #lastWords: string | undefined;
  /** A goodbye signed ahead of time, because a closing window has no time to sign one. */
  #goodbye: string | undefined;
  #closed = false;

  constructor(private readonly options: RelayChannelOptions) {
    this.#keys = this.#derive();
    void this.#keys.then(() => {
      for (const url of options.relayUrls) this.#connect(url, RECONNECT_MS);
    });
    this.#alive = setInterval(() => this.#beat(), ALIVE_EVERY_MS);
  }

  get peers(): PeerId[] {
    return [...this.#members.keys()];
  }

  has(peer: PeerId): boolean {
    return this.#members.has(peer);
  }

  /** Asks whoever cannot be reached directly to answer through the relays. */
  seek(): void {
    if (this.#closed) return;
    clearInterval(this.#hello);
    let tries = 0;
    const ask = () => {
      this.#publish({ t: 'hello' });
      tries += 1;
      if (tries >= HELLO_TRIES) clearInterval(this.#hello);
    };
    this.#hello = setInterval(ask, HELLO_EVERY_MS);
    ask();
  }

  send(data: string, peers: PeerId[]): void {
    const to = this.#sessionsOf(peers);
    if (to) this.#publish({ t: 'data', to, d: data });
  }

  /** `data` reaches the others along with our goodbye. */
  setLastWords(data: string): void {
    this.#lastWords = data;
    this.#prepareGoodbye();
  }

  /** Says goodbye at once, without waiting for anything. */
  farewell(): void {
    if (this.#goodbye) this.#deliver(this.#goodbye);
    this.#goodbye = undefined;
  }

  /** Stops talking to someone who is now reached directly. */
  forget(peer: PeerId): void {
    if (this.#members.delete(peer)) this.#prepareGoodbye();
  }

  drop(peer: PeerId): void {
    this.#dropped.add(peer);
    this.forget(peer);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    const to = this.#sessionsOf(this.peers);
    if (to) this.#publish({ t: 'bye', to });
    this.#closed = true;
    clearInterval(this.#hello);
    clearInterval(this.#alive);
    for (const timer of this.#retries) clearTimeout(timer);
    this.#members.clear();
    await this.#outbox;
    for (const socket of this.#sockets.values()) socket.close();
  }

  async #derive() {
    const { room, password } = this.options;
    const [topic, key] = await Promise.all(
      ['topic', 'key'].map((use) =>
        sha256(JSON.stringify(['openparty-fallback-v1', use, room, password])),
      ),
    );
    if (!topic || !key) throw new Error('no-key');
    return {
      topic: toHex(topic),
      // Kinds in this range are passed on and not stored.
      kind: 20_000 + ((((topic[0] ?? 0) << 8) | (topic[1] ?? 0)) % 10_000),
      secret: await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']),
    };
  }

  #connect(url: string, delayMs: number): void {
    if (this.#closed) return;
    const socket = new WebSocket(url);
    this.#sockets.set(url, socket);
    let opened = false;
    socket.onopen = async () => {
      opened = true;
      const { topic, kind } = await this.#keys;
      const since = Math.floor(Date.now() / 1000) - 60;
      socket.send(JSON.stringify(['REQ', 'party', { kinds: [kind], '#x': [topic], since }]));
      // A hello sent while this socket was still opening never got here.
      if (this.#hello !== undefined && this.#members.size === 0) this.#publish({ t: 'hello' });
    };
    socket.onmessage = ({ data }) => {
      this.#inbox = this.#inbox.then(() => this.#receive(String(data))).catch(() => {});
    };
    socket.onclose = () => {
      if (this.#closed) return;
      const next = opened ? RECONNECT_MS : Math.min(delayMs * 2, MAX_RECONNECT_MS);
      const timer = setTimeout(() => {
        this.#retries.delete(timer);
        this.#connect(url, next);
      }, delayMs);
      this.#retries.add(timer);
    };
  }

  #sessionsOf(peers: PeerId[]): Record<string, string> | undefined {
    const entries = peers.flatMap((peer) => {
      const member = this.#members.get(peer);
      return member ? [[peer, member.session] as const] : [];
    });
    return entries.length ? Object.fromEntries(entries) : undefined;
  }

  #publish(message: Omit<Body, 's' | 'n'>): void {
    if (this.#closed) return;
    const frame = this.#seal(message);
    this.#outbox = this.#outbox.then(async () => this.#deliver(await frame)).catch(() => {});
  }

  #prepareGoodbye(): void {
    const to = this.#sessionsOf(this.peers);
    if (!to || this.#closed) {
      this.#goodbye = undefined;
      return;
    }
    const words = this.#lastWords === undefined ? {} : { d: this.#lastWords };
    const frame = this.#seal({ t: 'bye', to, ...words });
    this.#outbox = this.#outbox
      .then(async () => {
        this.#goodbye = await frame;
      })
      .catch(() => {});
  }

  #deliver(frame: string): void {
    for (const socket of this.#sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(frame);
    }
  }

  /** Turns a message into a signed and encrypted relay event. */
  async #seal(message: Omit<Body, 's' | 'n'>): Promise<string> {
    const body = JSON.stringify({ ...message, s: this.#session, n: this.#sent++ });
    const { topic, kind, secret } = await this.#keys;
    const { identity } = this.options;
    const { x, y } = identity.signPubJwk;
    const signature = await identity.sign(text.encode(topic + body));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = text.encode(JSON.stringify([x, y, toBase64(signature), body]));
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, plain),
    );
    const content = toBase64(Uint8Array.from([...iv, ...sealed]));
    const event = {
      pubkey: toHex(this.#signer.publicKey),
      created_at: Math.floor(Date.now() / 1000),
      kind,
      tags: [['x', topic]],
      content,
    };
    const id = await sha256(
      JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, content]),
    );
    const sig = toHex(await schnorr.signAsync(id, this.#signer.secretKey));
    return JSON.stringify(['EVENT', { ...event, id: toHex(id), sig }]);
  }

  /** Returns who sent a frame and what it says, or nothing for anything not to be trusted. */
  async #open(frame: string): Promise<{ from: PeerId; body: Body } | undefined> {
    const [type, , event] = JSON.parse(frame) as [string, unknown, { content?: unknown }?];
    const content = event?.content;
    if (type !== 'EVENT' || typeof content !== 'string' || content.length > MAX_CONTENT_CHARS) {
      return undefined;
    }
    const { topic, secret } = await this.#keys;
    const bytes = fromBase64(content);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12) },
      secret,
      bytes.slice(12),
    );
    const [x, y, signature, raw] = envelopeSchema.parse(
      JSON.parse(new TextDecoder().decode(plain)),
    );
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x, y },
      algorithm,
      false,
      ['verify'],
    );
    const signed = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64(signature),
      text.encode(topic + raw),
    );
    if (!signed) return undefined;
    return { from: await userIdOf(x, y), body: bodySchema.parse(JSON.parse(raw)) };
  }

  async #receive(frame: string): Promise<void> {
    const opened = await this.#open(frame);
    if (!opened || this.#closed) return;
    const { from, body } = opened;
    const { identity, isDirect } = this.options;
    if (from === identity.userId || this.#dropped.has(from)) return;
    // Every relay delivers its own copy.
    const copy = `${from} ${body.s} ${body.n}`;
    if (this.#seen.has(copy) || this.#departed.has(`${from} ${body.s}`)) return;
    this.#seen.add(copy);
    if (this.#seen.size > MAX_REMEMBERED) this.#seen.delete(this.#seen.values().next().value ?? '');

    const forUs = body.to?.[identity.userId] === this.#session;
    if (body.t !== 'hello' && !forUs) return;
    if (body.t === 'bye') {
      this.#departed.add(`${from} ${body.s}`);
      if (!this.#members.has(from)) return;
      if (body.d !== undefined) this.options.onData(from, body.d);
      this.forget(from);
      this.options.onLeave(from);
      return;
    }
    if (isDirect(from)) {
      // They may not have noticed yet that the direct connection is up.
      if (body.t === 'data' && body.d !== undefined) this.options.onData(from, body.d);
      return;
    }
    const known = this.#members.get(from);
    if (!known && this.#members.size >= MAX_PEERS - 1) return;
    this.#members.set(from, { session: body.s, heardAt: Date.now() });
    if (known?.session !== body.s) this.#prepareGoodbye();
    // Answered before joining, so that the answer arrives ahead of what joining sends.
    if (body.t === 'hello') this.#publish({ t: 'welcome', to: { [from]: body.s } });
    if (!known) this.options.onJoin(from);
    if (body.t === 'data' && body.d !== undefined) this.options.onData(from, body.d);
  }

  #beat(): void {
    for (const [peer, { heardAt }] of this.#members) {
      if (Date.now() - heardAt < SILENCE_MS) continue;
      this.forget(peer);
      this.options.onLeave(peer);
    }
    // Relays turn away old events, so the goodbye is signed again and again.
    this.#prepareGoodbye();
    const to = this.#sessionsOf(this.peers);
    if (to) this.#publish({ t: 'alive', to });
  }
}
