import {
  type CallStatus,
  type ChatEntry,
  Clock,
  type ControlMode,
  decodeMessage,
  encodeMessage,
  MAX_PEERS,
  type Message,
  type Playback,
  PROTOCOL_VERSION,
  type Presence,
  type Profile,
  type Reaction,
  randomToken,
  type VideoRef,
} from '@openparty/protocol';
import { Emitter } from './emitter.ts';
import { RateLimiter } from './rate-limit.ts';
import type { PeerId, Transport } from './transport.ts';

export interface Member {
  id: PeerId;
  profile?: Profile;
  presence: Presence;
  call: CallStatus;
  connected: boolean;
}

/** What every video should be doing. `atMs` is on this computer's clock. */
export interface Target {
  playback: Playback;
  atMs: number;
  seq: number;
  waitingFor: PeerId[];
  by?: PeerId;
}

export interface PartyEvents {
  /** Members, host, settings or video changed. */
  change: undefined;
  target: Target;
  chat: ChatEntry;
  /** Seen for a moment and never stored. */
  reaction: { from: PeerId; emoji: Reaction };
  /** The host removed us, or our version does not match. */
  ended: 'removed' | 'version' | 'full';
  /** Move to a new private room, keeping the party going. */
  rekey: { room: string; password: string };
}

export interface PartyOptions {
  transport: Transport;
  profile: Profile;
  /** Omit when starting a party. */
  hostId?: PeerId;
  now?: () => number;
}

const PING_INTERVAL_MS = 5000;
const STATE_INTERVAL_MS = 5000;
const HOST_GRACE_MS = 15_000;
const CUT_OFF_GRACE_MS = 10_000;
const SWITCH_GRACE_MS = 30_000;
/**
 * How long a newcomer waits for a host before starting the party again. A live host answers
 * sooner: directly within seconds, or through the relays, which are asked after 8, 11 and 14 s.
 * It also has to fit in one connection attempt (20 s), as each new one starts from nothing.
 */
const VACANT_SECONDS = 15;
/** What must be left of that wait when someone appears, as they may bring the host's roster. */
const NEWCOMER_SECONDS = 4;
/** How long someone who restarted a party lets a newcomer show that they are the real host. */
const ADMIT_DELAY_MS = 2000;
const MAX_CHAT = 500;
const NO_CALL: CallStatus = { inCall: false, mic: false, camera: false };

export function positionAt(target: Pick<Target, 'playback' | 'waitingFor' | 'atMs'>, atMs: number) {
  const { paused, positionMs, rate } = target.playback;
  if (paused || target.waitingFor.length > 0) return positionMs;
  return Math.max(0, positionMs + (atMs - target.atMs) * rate);
}

/**
 * The shared state of a party. One member is the host: it orders playback changes and
 * decides who may make them. Everyone else follows the host's `roster` and `state`.
 *
 * When everyone left and people come back with the old invite, whoever waited longest restarts
 * the party. The term shows it: 0 at first and 1 once someone follows, where a host that was
 * handed the party has at least 2. A restarted party gives way to a real one.
 */
export class Party extends Emitter<PartyEvents> {
  readonly selfId: PeerId;
  readonly chat: ChatEntry[] = [];
  video: VideoRef | undefined;
  control: ControlMode = 'everyone';

  #transport: Transport;
  #unsubscribe: (() => void)[] = [];
  #left = false;
  #profile: Profile;
  /** In joining order. The first member is the host. */
  #members: PeerId[] = [];
  #term = 0;
  #details = new Map<PeerId, Omit<Member, 'id' | 'connected'>>();
  #presence: Presence = 'no-video';
  #call: CallStatus = NO_CALL;
  #target: Target | undefined;
  /** People the party decided not to wait for, until they are ready again. */
  #skipped = new Set<PeerId>();
  #clock = new Clock();
  #limits = new Map<PeerId, { all: RateLimiter; chat: RateLimiter; reaction: RateLimiter }>();
  readonly #ownReactions: RateLimiter;
  #timers: ReturnType<typeof setInterval>[] = [];
  #hostTimer: ReturnType<typeof setTimeout> | undefined;
  #missingTimer: ReturnType<typeof setTimeout> | undefined;
  #hostSaidBye = false;
  /** Someone who took over before we saw our host leave. */
  #early: { from: PeerId; roster: Extract<Message, { type: 'roster' }> } | undefined;
  /** True after a host loses everyone, until shortly after people are back. */
  #cutOff = false;
  #cutOffTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #originalHost: PeerId;
  /** Seconds in the room without a host. */
  #vacant = 0;
  /** People connected to us who speak our version. */
  #greeted = new Set<PeerId>();
  /** People who treat us as the host, so they cannot be one too. */
  #followers = new Set<PeerId>();
  readonly #now: () => number;

  constructor(options: PartyOptions) {
    super();
    this.#now = options.now ?? Date.now;
    this.#ownReactions = new RateLimiter(2, 6, this.#now);
    this.#transport = options.transport;
    this.selfId = options.transport.selfId;
    this.#profile = options.profile;
    this.#originalHost = options.hostId ?? this.selfId;
    if (!options.hostId) {
      this.#members = [this.selfId];
      this.#term = 1;
    }
    this.#listen();
    this.#timers = [
      setInterval(() => this.#ping(), PING_INTERVAL_MS),
      setInterval(() => {
        if (this.isHost) this.#broadcastState();
      }, STATE_INTERVAL_MS),
      setInterval(() => this.#awaitHost(), 1000),
    ];
  }

  get hostId(): PeerId | undefined {
    return this.#members[0];
  }
  get isHost(): boolean {
    return this.hostId === this.selfId;
  }
  /** False until the host has let us in, and while the host is unreachable. */
  get ready(): boolean {
    return this.isHost || (this.hostId !== undefined && this.#isConnected(this.hostId));
  }
  get canControl(): boolean {
    return this.isHost || (this.ready && this.control === 'everyone');
  }
  get target(): Target | undefined {
    return this.#target;
  }
  get transport(): Transport {
    return this.#transport;
  }
  get members(): Member[] {
    return this.#members.map((id) =>
      id === this.selfId
        ? {
            id,
            profile: this.#profile,
            presence: this.#presence,
            call: this.#call,
            connected: true,
          }
        : {
            id,
            presence: 'no-video',
            call: NO_CALL,
            ...this.#details.get(id),
            connected: this.#isConnected(id),
          },
    );
  }

  setProfile(profile: Profile): void {
    this.#profile = profile;
    this.#send({ type: 'profile', profile });
    this.emit('change', undefined);
  }

  setPlayback(playback: Playback): void {
    if (this.isHost) this.#applyPlayback(playback, this.selfId);
    else if (this.canControl) this.#send({ type: 'control', playback }, this.hostId);
  }

  setVideo(video: VideoRef): void {
    if (!this.isHost) return;
    this.video = video;
    this.#send({ type: 'video', video });
    this.emit('change', undefined);
  }

  setPresence(presence: Presence): void {
    if (presence === this.#presence) return;
    this.#presence = presence;
    this.#send({ type: 'presence', presence });
    if (this.isHost) this.#updateWaiting(this.selfId);
    this.emit('change', undefined);
  }

  setCall(status: CallStatus): void {
    this.#call = status;
    this.#send({ type: 'call', status });
    this.emit('change', undefined);
  }

  setControl(control: ControlMode): void {
    if (!this.isHost) return;
    this.control = control;
    this.#broadcastRoster();
  }

  /** Stop waiting for people who are watching an ad or buffering. */
  continueAnyway(): void {
    if (this.isHost) this.#skipWaiting();
    else if (this.canControl) this.#send({ type: 'continue' }, this.hostId);
  }

  sendChat(text: string): void {
    const message = decodeMessage(encodeMessage({ type: 'chat', id: randomToken(), text }));
    if (message?.type !== 'chat') return;
    this.#send(message);
    this.#addChat(this.selfId, message.id, message.text);
  }

  /** A burst is fine; a held key is not. */
  sendReaction(emoji: Reaction): void {
    if (!this.ready || !this.#ownReactions.take()) return;
    this.#send({ type: 'reaction', emoji });
    this.emit('reaction', { from: this.selfId, emoji });
  }

  remove(peer: PeerId, rekey: boolean): void {
    if (!this.isHost || peer === this.selfId || !this.#members.includes(peer)) return;
    this.#send({ type: 'removed', peer });
    this.#members = this.#members.filter((id) => id !== peer);
    const next = { room: randomToken(), password: randomToken() };
    if (rekey) {
      // Nobody else can be the host of a room that is ours alone.
      if (this.#isRestart(this.selfId, this.#term)) this.#term = 2;
      for (const id of this.#members) {
        if (id !== this.selfId) this.#send({ type: 'rekey', ...next }, id);
      }
    }
    // Leaves time for the last messages to be delivered.
    setTimeout(() => {
      this.#transport.drop(peer);
      if (rekey) this.emit('rekey', next);
    }, 300);
    this.#broadcastRoster();
    this.#updateWaiting();
    this.#broadcastState();
  }

  /** Continues the same party over a new connection. */
  async switchTransport(transport: Transport): Promise<void> {
    const old = this.#transport;
    for (const stop of this.#unsubscribe) stop();
    this.#transport = transport;
    this.#listen();
    await old.close();
    clearTimeout(this.#missingTimer);
    this.#missingTimer = setTimeout(() => {
      if (this.isHost) this.#pruneMembers();
      else this.#checkHost();
    }, SWITCH_GRACE_MS);
    this.emit('change', undefined);
  }

  /** Joins the same party again, after connecting failed. */
  async reconnect(create: () => Transport): Promise<void> {
    for (const stop of this.#unsubscribe) stop();
    await this.#transport.close();
    // Leaving while the old connection was closing must not open a new one.
    if (this.#left) return;
    this.#transport = create();
    this.#listen();
  }

  async leave(): Promise<void> {
    this.#left = true;
    this.#send({ type: 'bye' });
    this.#transport.farewell();
    for (const timer of this.#timers) clearInterval(timer);
    clearTimeout(this.#hostTimer);
    clearTimeout(this.#missingTimer);
    clearTimeout(this.#cutOffTimer);
    for (const stop of this.#unsubscribe) stop();
    this.clearHandlers();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await this.#transport.close();
    this.#details.clear();
    this.chat.length = 0;
  }

  // Connections

  #listen(): void {
    const transport = this.#transport;
    this.#vacant = 0;
    this.#greeted.clear();
    this.#followers.clear();
    transport.setLastWords(encodeMessage({ type: 'bye' }));
    this.#unsubscribe = [
      transport.on('join', (peer) => this.#onJoin(peer)),
      transport.on('leave', (peer) => this.#onLeave(peer)),
      transport.on('message', ({ from, data }) => this.#onData(from, data)),
    ];
    for (const peer of transport.peers) this.#onJoin(peer);
  }

  #isConnected(peer: PeerId): boolean {
    return peer === this.selfId || this.#transport.peers.includes(peer);
  }

  #onJoin(peer: PeerId): void {
    this.#vacant = Math.min(this.#vacant, VACANT_SECONDS - NEWCOMER_SECONDS);
    this.#send({ type: 'hello', version: PROTOCOL_VERSION }, peer);
    this.#send({ type: 'profile', profile: this.#profile }, peer);
    this.#send({ type: 'presence', presence: this.#presence }, peer);
    this.#send({ type: 'call', status: this.#call }, peer);
    if (peer === this.hostId) {
      clearTimeout(this.#hostTimer);
      this.#hostSaidBye = false;
      this.#startClock();
    }
    if (this.#cutOff && this.#transport.peers.length === 1) {
      this.#cutOffTimer = setTimeout(() => {
        this.#cutOff = false;
      }, CUT_OFF_GRACE_MS);
    }
    this.emit('change', undefined);
  }

  #markCutOff(): void {
    clearTimeout(this.#cutOffTimer);
    this.#cutOff = true;
  }

  #onLeave(peer: PeerId): void {
    this.#limits.delete(peer);
    this.#details.delete(peer);
    this.#greeted.delete(peer);
    this.#followers.delete(peer);
    if (this.isHost) {
      if (this.#transport.peers.length === 0) this.#markCutOff();
      this.#members = this.#members.filter((id) => id !== peer);
      this.#skipped.delete(peer);
      this.#broadcastRoster();
      this.#updateWaiting();
    } else if (peer === this.hostId) {
      this.#checkHost();
    }
    this.emit('change', undefined);
  }

  #pruneMembers(): void {
    this.#members = this.#members.filter((id) => this.#isConnected(id));
    this.#broadcastRoster();
    this.#updateWaiting();
  }

  /** Counts ticks and not time, so that waking up from sleep does not end the wait. */
  #awaitHost(): void {
    if (this.hostId !== undefined) return;
    // Silence only means that nobody is here if we could have heard them.
    if (!this.#transport.listening || this.#isConnected(this.#originalHost)) this.#vacant = 0;
    else if (++this.#vacant >= VACANT_SECONDS) this.#restart();
  }

  /** Everyone had left: the party goes on with us as the host. */
  #restart(): void {
    this.#members = [
      this.selfId,
      ...this.#transport.peers.filter((peer) => this.#greeted.has(peer)),
    ];
    this.#broadcastRoster();
  }

  /** `true` for a host that nobody handed the party to. */
  #isRestart(host: PeerId, term: number): boolean {
    return host !== this.#originalHost && term < 2;
  }

  /** The host is gone: the longest-connected member who is still here takes over. */
  #checkHost(): void {
    const host = this.hostId;
    if (!host || this.#isConnected(host)) return;
    const early = this.#early;
    this.#early = undefined;
    if (early && this.#isConnected(early.from)) this.#onRival(early.from, early.roster);
    if (this.hostId !== host) return;
    clearTimeout(this.#hostTimer);
    const alone = this.#transport.peers.length === 0;
    if (alone && !this.#hostSaidBye) {
      // We may be the one who lost the connection, so give it time to come back.
      this.#hostTimer = setTimeout(() => this.#elect(), HOST_GRACE_MS);
    } else {
      this.#elect();
    }
  }

  #elect(): void {
    const host = this.hostId;
    if (!host || this.#isConnected(host)) return;
    const remaining = this.#members.filter((id) => id !== host && this.#isConnected(id));
    if (remaining[0] !== this.selfId) return;
    if (this.#transport.peers.length === 0) this.#markCutOff();
    this.#members = remaining;
    this.#term += 1;
    this.#hostSaidBye = false;
    this.#skipped.clear();
    if (this.#target) {
      const now = this.#now();
      this.#target = {
        ...this.#target,
        playback: { ...this.#target.playback, positionMs: positionAt(this.#target, now) },
        atMs: now,
        seq: this.#target.seq + 1,
      };
    }
    this.#broadcastRoster();
    this.#updateWaiting();
    if (this.video) this.#send({ type: 'video', video: this.video });
    this.#broadcastState();
  }

  // Messages

  #send(message: Message, to?: PeerId): void {
    this.#transport.send(encodeMessage(message), to);
  }

  #onData(from: PeerId, data: unknown): void {
    let limits = this.#limits.get(from);
    if (!limits) {
      limits = {
        all: new RateLimiter(30, 80, this.#now),
        chat: new RateLimiter(1, 8, this.#now),
        // A little above what we let ourselves send, as messages can arrive bunched.
        reaction: new RateLimiter(3, 10, this.#now),
      };
      this.#limits.set(from, limits);
    }
    if (!limits.all.take()) return;
    const message = decodeMessage(data);
    if (!message || (message.type === 'chat' && !limits.chat.take())) return;
    if (message.type === 'reaction' && !limits.reaction.take()) return;
    if (this.isHost) this.#onHostMessage(from, message);
    if (from === this.hostId) this.#onMessageFromHost(message);
    this.#onMemberMessage(from, message);
  }

  /** Messages anyone may send to anyone. */
  #onMemberMessage(from: PeerId, message: Message): void {
    switch (message.type) {
      case 'hello':
        if (message.version === PROTOCOL_VERSION) this.#greeted.add(from);
        return;
      case 'roster':
        if (from !== this.hostId) this.#onRival(from, message);
        return;
      case 'profile':
        this.#updateDetails(from, { profile: message.profile });
        return;
      case 'presence':
        this.#updateDetails(from, { presence: message.presence });
        if (this.isHost) this.#updateWaiting(from);
        return;
      case 'call':
        this.#updateDetails(from, { call: message.status });
        return;
      case 'chat':
        if (this.#members.includes(from)) this.#addChat(from, message.id, message.text);
        return;
      case 'reaction':
        if (this.#members.includes(from)) this.emit('reaction', { from, emoji: message.emoji });
        return;
      case 'bye':
        if (from === this.hostId) this.#hostSaidBye = true;
        return;
    }
  }

  #onHostMessage(from: PeerId, message: Message): void {
    switch (message.type) {
      case 'hello':
        this.#followers.delete(from);
        if (this.#members.includes(from) || !this.#isRestart(this.selfId, this.#term)) {
          this.#admit(from, message.version);
          return;
        }
        // Naming a host in our roster could make them yield to us while we yield to them.
        setTimeout(() => {
          if (!this.#left && this.isHost && this.#isConnected(from)) {
            this.#admit(from, message.version);
          }
        }, ADMIT_DELAY_MS);
        return;
      case 'control':
        if (this.#members.includes(from) && this.control === 'everyone') {
          this.#applyPlayback(message.playback, from);
        }
        return;
      case 'continue':
        if (this.#members.includes(from) && this.control === 'everyone') this.#skipWaiting();
        return;
      case 'ping':
        if (this.#members.includes(from)) {
          this.#followers.add(from);
          if (this.#term === 0) {
            this.#term = 1;
            this.#broadcastRoster();
            this.#broadcastState();
          }
        }
        this.#send({ type: 'pong', sentMs: message.sentMs, hostTimeMs: this.#now() }, from);
        return;
    }
  }

  #onMessageFromHost(message: Message): void {
    switch (message.type) {
      case 'hello':
        if (message.version !== PROTOCOL_VERSION) this.emit('ended', 'version');
        return;
      case 'roster':
        // Our host yielded to another one, whose video comes next.
        if (message.members[0] !== this.hostId) this.video = undefined;
        this.#followRoster(message);
        return;
      case 'state': {
        if (message.term !== this.#term || message.seq < (this.#target?.seq ?? 0)) return;
        this.#target = {
          playback: message.playback,
          atMs: message.hostTimeMs - this.#clock.offsetMs,
          seq: message.seq,
          waitingFor: message.waitingFor,
          ...(message.by ? { by: message.by } : {}),
        };
        this.emit('target', this.#target);
        return;
      }
      case 'video':
        this.video = message.video;
        this.emit('change', undefined);
        return;
      case 'pong':
        this.#clock.addSample(message.sentMs, message.hostTimeMs, this.#now());
        return;
      case 'removed':
        if (message.peer === this.selfId) this.emit('ended', 'removed');
        else this.#transport.drop(message.peer);
        return;
      case 'rekey':
        this.emit('rekey', { room: message.room, password: message.password });
        return;
    }
  }

  #admit(peer: PeerId, version: number): void {
    if (version !== PROTOCOL_VERSION) return;
    if (!this.#members.includes(peer)) {
      if (this.#members.length >= MAX_PEERS) {
        this.#send({ type: 'removed', peer });
        return;
      }
      this.#members.push(peer);
    }
    this.#broadcastRoster();
    if (this.video) this.#send({ type: 'video', video: this.video }, peer);
    this.#broadcastState();
  }

  #followRoster(roster: Extract<Message, { type: 'roster' }>): void {
    if (roster.term < this.#term) return;
    const before = this.hostId;
    const newHost = before !== roster.members[0];
    const newTerm = roster.term !== this.#term;
    this.#term = roster.term;
    this.#members = roster.members;
    this.control = roster.control;
    if (newTerm || newHost) {
      this.#target = undefined;
      this.#startClock();
    }
    // What a host told us before we followed them was ignored, so ask for it again. Everyone,
    // because the one we were sent to may have yielded too.
    if (newHost && before !== undefined) {
      this.#send({ type: 'hello', version: PROTOCOL_VERSION });
    }
    this.emit('change', undefined);
  }

  /** Someone other than our host says they are the host. */
  #onRival(from: PeerId, roster: Extract<Message, { type: 'roster' }>): void {
    if (roster.members[0] !== from) return;
    const current = this.hostId;
    if (!roster.members.includes(this.selfId)) {
      // They may not have been the host yet when we said hello.
      const restarted = this.isHost && this.#isRestart(this.selfId, this.#term);
      if (current === undefined || (restarted && this.#yieldsTo(from, roster))) {
        this.#send({ type: 'hello', version: PROTOCOL_VERSION }, from);
      }
      return;
    }
    if (this.isHost) {
      if (this.#followers.has(from) || !this.#yieldsTo(from, roster)) {
        this.#broadcastRoster();
        return;
      }
      if (this.#isRestart(this.selfId, this.#term)) this.#handOver(roster);
    } else if (current === undefined) {
      // First contact: wait for the host named in the invite unless they have left.
      if (from !== this.#originalHost && this.#isConnected(this.#originalHost)) return;
    } else if (from === this.#originalHost && this.#isRestart(current, this.#term)) {
      // The real host was here all along, or is back.
      this.video = undefined;
    } else {
      if (this.#isConnected(current)) {
        // They may have noticed before us that the host is gone. They will not say it again.
        this.#early = { from, roster };
        return;
      }
      // Only the member who is next in line may take over, or a real host after a restarted one.
      const real = this.#isRestart(current, this.#term) && !this.#isRestart(from, roster.term);
      const next = this.#members.find((id) => id !== current && this.#isConnected(id));
      if (next !== from && !real) return;
    }
    clearTimeout(this.#hostTimer);
    clearTimeout(this.#cutOffTimer);
    this.#cutOff = false;
    this.#term = 0;
    this.#hostSaidBye = false;
    this.#followRoster(roster);
  }

  /** Two hosts must never both yield, so each case is decided the same way on both sides. */
  #yieldsTo(from: PeerId, { term, members }: Extract<Message, { type: 'roster' }>): boolean {
    const theyRestarted = this.#isRestart(from, term);
    if (this.#isRestart(this.selfId, this.#term)) {
      if (!theyRestarted || term > this.#term) return true;
      return term === this.#term && from < this.selfId;
    }
    if (theyRestarted) return false;
    // Yield only if we are the one who was cut off from the rest of the party.
    const theyHaveMore = members.filter((id) => id !== this.selfId).length > 1;
    return this.#cutOff && (this.selfId !== this.#originalHost || theyHaveMore);
  }

  /** Sends whoever follows us to the host we yield to. The others ignore it. */
  #handOver(roster: Extract<Message, { type: 'roster' }>): void {
    const members = [...new Set([...roster.members, ...this.#members])].slice(0, MAX_PEERS);
    this.#send({ ...roster, members });
    this.video = undefined;
  }

  // Playback

  #applyPlayback(playback: Playback, by: PeerId): void {
    this.#target = {
      playback,
      atMs: this.#now(),
      seq: (this.#target?.seq ?? 0) + 1,
      waitingFor: this.#target?.waitingFor ?? [],
      by,
    };
    this.#broadcastState();
  }

  #updateWaiting(changed?: PeerId): void {
    if (changed && this.#presenceOf(changed) === 'ready') this.#skipped.delete(changed);
    if (!this.#target) return;
    const waitingFor = this.#members.filter(
      (id) => ['ad', 'buffering'].includes(this.#presenceOf(id)) && !this.#skipped.has(id),
    );
    const before = this.#target.waitingFor;
    if (waitingFor.length === before.length && waitingFor.every((id) => before.includes(id)))
      return;
    const now = this.#now();
    this.#target = {
      ...this.#target,
      playback: { ...this.#target.playback, positionMs: positionAt(this.#target, now) },
      atMs: now,
      seq: this.#target.seq + 1,
      waitingFor,
    };
    this.#broadcastState();
  }

  #skipWaiting(): void {
    for (const id of this.#target?.waitingFor ?? []) this.#skipped.add(id);
    this.#updateWaiting();
  }

  #presenceOf(peer: PeerId): Presence {
    return peer === this.selfId
      ? this.#presence
      : (this.#details.get(peer)?.presence ?? 'no-video');
  }

  #broadcastState(): void {
    const target = this.#target;
    if (!target) return;
    this.#send({
      type: 'state',
      term: this.#term,
      seq: target.seq,
      hostTimeMs: target.atMs,
      playback: target.playback,
      waitingFor: target.waitingFor,
      ...(target.by ? { by: target.by } : {}),
    });
    this.emit('target', target);
  }

  #broadcastRoster(): void {
    this.#send({
      type: 'roster',
      term: this.#term,
      members: this.#members,
      control: this.control,
    });
    this.emit('change', undefined);
  }

  // Helpers

  #startClock(): void {
    this.#clock.reset();
    for (let i = 0; i < 5; i++) setTimeout(() => this.#ping(), i * 150);
  }

  #ping(): void {
    const host = this.hostId;
    if (this.isHost || !host || !this.#isConnected(host)) return;
    this.#send({ type: 'ping', sentMs: this.#now() }, host);
  }

  #updateDetails(peer: PeerId, change: Partial<Member>): void {
    const current = this.#details.get(peer) ?? { presence: 'no-video' as const, call: NO_CALL };
    this.#details.set(peer, { ...current, ...change });
    this.emit('change', undefined);
  }

  #addChat(from: PeerId, id: string, text: string): void {
    if (this.chat.some((entry) => entry.id === id && entry.from === from)) return;
    const entry: ChatEntry = {
      id,
      from,
      // Kept with the message, so names stay correct after someone leaves.
      name: this.members.find((member) => member.id === from)?.profile?.nickname ?? '?',
      text,
      atMs: this.#now(),
    };
    this.chat.push(entry);
    if (this.chat.length > MAX_CHAT) this.chat.shift();
    this.emit('chat', entry);
  }
}
