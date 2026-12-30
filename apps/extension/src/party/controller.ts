import {
  Call,
  type CaptureSource,
  createIdentity,
  exportIdentity,
  importIdentity,
  ManualTransport,
  Party,
  RelayTransport,
  type Transport,
  type TransportProblem,
} from '@openparty/p2p';
import {
  decodeInvite,
  encodeInvite,
  type Profile,
  type Reaction,
  type RelayInvite,
  randomToken,
  type Turn,
  turnSchema,
} from '@openparty/protocol';
import { isSameVideo, parseWebUrl, siteFor } from '../adapters/registry.ts';
import type { FromPlayer } from '../messages.ts';
import { type Settings, toNetworkConfig } from '../settings.ts';
import { Retries } from './retries.ts';
import { VideoTab } from './video-tab.ts';

type Identity = Awaited<ReturnType<typeof createIdentity>>;

export interface ControllerEvents {
  onChange: () => void;
  onReaction: (reaction: { from: string; emoji: Reaction }) => void;
  onProblem: (problem: TransportProblem) => void;
  /** The host ended it for us. Nothing has been closed yet. */
  onEnded: (reason: 'removed' | 'version' | 'full') => void;
  /** What joining again would need. `identity` is set while the invite names us as the host. */
  onInvite: (invite: string, identity: string | undefined) => void;
}

/** What the controller needs from around it. */
export interface Surroundings extends ControllerEvents {
  profile: Profile;
  settings: Settings;
  /** The settings as they are now. */
  loadSettings: () => Promise<Settings>;
  /** Moves the video tab, only if we may use that site. */
  follow: (url: URL) => Promise<unknown>;
  capture: CaptureSource;
}

/** Joins the party, the call and the video tab together. */
export class Controller {
  party!: Party;
  call!: Call;
  readonly tab: VideoTab;
  private settings: Settings;
  invite: string | undefined;
  blocked = false;
  driftMs = 0;
  /** What happened while connecting, newest last. Shown when it fails. */
  readonly log: string[] = [];
  /** The servers the current connection was made with. */
  network = '';
  #people = 1;
  #ready = false;
  readonly retries = new Retries({
    // Someone alone has nobody to hear from, so a reachable relay is the most to expect.
    connected: () => {
      const { transport, ready, members } = this.party;
      const reachable = !(transport instanceof RelayTransport) || transport.online;
      return ready && (members.length > 1 || reachable);
    },
    again: () => this.#reconnect(),
    gaveUp: () => this.events.onProblem('connect-failed'),
    note: (text) => this.#note(text),
  });
  hasTab = false;
  /** What the video tab shows now. */
  page: { url: string; title: string } | undefined;

  #identity: Identity | undefined;
  #room: { room: string; password: string } | undefined;
  /** The TURN server our invites carry: the host's, whether that is us or not. */
  #turn: Turn | undefined;
  #playerActive = false;

  private constructor(
    readonly mode: 'relay' | 'manual',
    private readonly events: Surroundings,
  ) {
    this.settings = events.settings;
    this.tab = new VideoTab({
      onPage: (page) => this.#onPage(page),
      onMessage: (message) => this.#onPlayer(message),
      onActive: (active) => {
        this.#playerActive = active;
        if (!active) this.party.setPresence('no-video');
        if (active && this.party.isHost && !this.party.target) this.tab.send({ type: 'lead' });
        this.#pushTarget();
      },
    });
  }

  static async hostWithRelays(events: Surroundings): Promise<Controller> {
    const controller = new Controller('relay', events);
    const identity = await createIdentity();
    controller.#identity = identity;
    const room = { room: randomToken(), password: randomToken() };
    const { shareTurn, turn } = controller.settings;
    if (shareTurn) controller.#turn = turnSchema.safeParse(turn).data;
    await controller.#setInvite({ kind: 'relay', ...room, hostId: identity.userId });
    controller.#start(controller.#relayTransport(room));
    return controller;
  }

  /**
   * With the `identity` that the invite names as the host, takes that place again. Only for
   * someone who was alone: otherwise another person is the host by now.
   */
  static async joinWithRelays(
    invite: RelayInvite,
    events: Surroundings,
    identity?: string,
  ): Promise<Controller> {
    const controller = new Controller('relay', events);
    const own = identity === undefined ? undefined : await importIdentity(identity);
    const hosting = own?.userId === invite.hostId;
    controller.#identity = own && hosting ? own : await createIdentity();
    controller.#turn = invite.turn;
    await controller.#setInvite(invite);
    controller.#start(controller.#relayTransport(invite), hosting ? undefined : invite.hostId);
    return controller;
  }

  static hostWithCodes(events: Surroundings): Controller {
    const controller = new Controller('manual', events);
    controller.#start(new ManualTransport(toNetworkConfig(controller.settings)));
    return controller;
  }

  /** Returns the reply code to send back to the host. */
  static async joinWithCode(
    code: string,
    events: Surroundings,
  ): Promise<{ controller: Controller; reply: string }> {
    const offer = await decodeInvite(code);
    if (offer?.kind !== 'offer') throw new Error('invalid-code');
    const controller = new Controller('manual', events);
    const transport = new ManualTransport(toNetworkConfig(controller.settings));
    try {
      const reply = await encodeInvite(await transport.acceptOffer(offer));
      controller.#start(transport, offer.from);
      return { controller, reply };
    } catch (error) {
      await transport.close();
      throw error;
    }
  }

  async createGuestCode(): Promise<string> {
    return encodeInvite(await this.#manual().createOffer());
  }

  async acceptReply(code: string): Promise<void> {
    const answer = await decodeInvite(code);
    if (answer?.kind !== 'answer') throw new Error('invalid-code');
    await this.#manual().acceptAnswer(answer);
  }

  /** A host who came in with an invite, or closed the tab, has no video to share. */
  get needsTab(): boolean {
    return this.party.isHost && (!this.hasTab || !this.party.video);
  }

  /** What a host in need of a video could share: the page of our tab. */
  get offer(): URL | undefined {
    const url = this.needsTab && this.hasTab ? parseWebUrl(this.page?.url) : undefined;
    return url && siteFor(url).getVideoId(url) ? url : undefined;
  }

  sharePage(): void {
    if (this.page && this.offer) this.#share(this.page);
  }

  /** The shared video, when our tab is showing something else. */
  get missingVideo(): { url: URL; title: string } | undefined {
    const video = this.party.video;
    if (!video || this.party.isHost || isSameVideo(video.url, this.page?.url)) return undefined;
    const url = parseWebUrl(video.url);
    return url && { url, title: video.title };
  }

  /** The tab was closed, or shows a page we cannot use. */
  losePage(): void {
    this.page = undefined;
    this.party.setPresence('no-video');
    this.events.onChange();
  }

  /** `true` while someone speaks and the film should be quieter. */
  setSpeaking(speaking: boolean): void {
    const quieter = speaking && this.settings.lowerVolume;
    this.tab.send({ type: 'volume', factor: quieter ? 0.35 : 1 });
  }

  updateSettings(settings: Settings): void {
    this.settings = settings;
  }

  async leave(): Promise<void> {
    this.retries.stop();
    this.call.close();
    this.tab.end();
    await this.party.leave();
  }

  #start(transport: Transport, hostId?: string): void {
    const { profile, capture } = this.events;
    this.#watch(transport);
    this.party = new Party({ transport, profile, ...(hostId ? { hostId } : {}) });
    this.#ready = this.party.ready;
    this.call = new Call(this.party, capture);
    this.call.on('change', this.events.onChange);
    this.party.on('chat', this.events.onChange);
    this.party.on('reaction', this.events.onReaction);
    this.party.on('target', () => {
      this.#pushTarget();
      this.events.onChange();
    });
    this.party.on('change', () => {
      const people = this.party.members.length;
      if (this.party.ready && people !== this.#people) {
        this.#people = people;
        this.#note(`people in the party: ${people}`);
      }
      const entered = this.party.ready && !this.#ready;
      this.#ready = this.party.ready;
      if (entered && this.party.isHost) this.#note('no host here, so we are the host now');
      // A guest is in once the host has let them in or nobody was here; the host hears when a
      // friend arrives.
      if (this.party.ready && (entered || people > 1)) this.retries.succeed();
      void this.#followVideo();
      this.#pushTarget();
      this.events.onChange();
    });
    this.party.on('ended', this.events.onEnded);
    this.party.on('rekey', (room) => void this.#changeRoom(room));
    const how = this.mode === 'relay' ? '' : ' with codes';
    this.network = this.#network();
    this.#note(`${hostId ? 'joining' : 'hosting'}${how}; ${this.network}`);
    if (hostId && this.mode === 'relay') this.retries.watch();
  }

  #network(): string {
    const { iceServers, relayUrls } = toNetworkConfig(this.settings, this.#turn);
    const servers = iceServers.flatMap(({ urls }) => urls).join(', ');
    return `ICE: ${servers || 'none'}; relays: ${relayUrls?.join(', ') || 'default'}`;
  }

  #note(text: string): void {
    const line = `${new Date().toLocaleTimeString()} ${text}`;
    console.info('[OpenParty]', line);
    this.log.push(line);
    if (this.log.length > 100) this.log.shift();
    this.events.onChange();
  }

  /** Joins the same room again, with the settings as they are now. */
  async #reconnect(): Promise<void> {
    if (!this.#room) return;
    const room = this.#room;
    this.settings = await this.events.loadSettings();
    this.network = this.#network();
    this.#note(this.network);
    await this.party.reconnect(() => {
      const transport = this.#relayTransport(room);
      this.#watch(transport);
      return transport;
    });
  }

  #watch(transport: Transport): void {
    transport.on('debug', (text) => this.#note(text));
    transport.on('problem', (problem) => {
      this.#note(`problem: ${problem}`);
      for (const line of transport.diagnostics()) this.#note(line);
      // Only our own way in is worth retrying: not a friend's, and not a full or locked room.
      const retryable = problem === 'relay-failed' || problem === 'connect-failed';
      const outside =
        !this.party.ready || (problem === 'relay-failed' && this.party.members.length < 2);
      if (retryable && outside) {
        // A host is in their own party from the start, so only a failure begins the count.
        if (this.party.isHost && this.retries.current === 0) this.retries.watch();
        if (this.retries.fail()) return;
      }
      this.events.onProblem(problem);
    });
  }

  #manual(): ManualTransport {
    const { transport } = this.party;
    if (!(transport instanceof ManualTransport)) throw new Error('not-manual');
    return transport;
  }

  #relayTransport(room: { room: string; password: string }): RelayTransport {
    this.#room = { room: room.room, password: room.password };
    if (!this.#identity) throw new Error('no-identity');
    return new RelayTransport(room, this.#identity, toNetworkConfig(this.settings, this.#turn));
  }

  async #setInvite(invite: RelayInvite): Promise<void> {
    this.invite = await encodeInvite({ ...invite, ...(this.#turn ? { turn: this.#turn } : {}) });
    const ours = this.#identity?.userId === invite.hostId;
    this.events.onInvite(
      this.invite,
      ours ? exportIdentity(this.#identity as Identity) : undefined,
    );
  }

  async #changeRoom(room: { room: string; password: string }): Promise<void> {
    if (this.mode !== 'relay') return;
    const transport = this.#relayTransport(room);
    this.#watch(transport);
    const hostId = this.party.hostId ?? this.party.selfId;
    await this.#setInvite({ kind: 'relay', ...room, hostId });
    await this.party.switchTransport(transport);
  }

  #onPage(page: { url: string; title: string }): void {
    const url = parseWebUrl(page.url);
    if (!url) return;
    const changed = !isSameVideo(page.url, this.page?.url);
    this.page = page;
    if (this.party.isHost && siteFor(url).getVideoId(url)) {
      this.#share(page);
      if (changed) this.tab.send({ type: 'lead' });
    }
    void this.#followVideo();
    this.#pushTarget();
    this.events.onChange();
  }

  #share(page: { url: string; title: string }): void {
    const url = parseWebUrl(page.url);
    if (!url) return;
    const video = { url: siteFor(url).shareUrl(url), title: page.title.slice(0, 300) };
    const shared = this.party.video;
    if (video.url === shared?.url && video.title === shared.title) return;
    this.party.setVideo(video);
    if (!this.party.target) this.tab.send({ type: 'lead' });
  }

  /**
   * Moves a guest to the next episode, but only within a site they already allowed. Never away
   * from the page where they joined: that one they open themselves.
   */
  async #followVideo(): Promise<void> {
    const missing = this.missingVideo;
    const current = parseWebUrl(this.page?.url);
    if (isSameVideo(this.party.video?.url, this.page?.url)) this.#watched = true;
    if (!this.#watched || !missing || !current || siteFor(current) !== siteFor(missing.url)) return;
    if (this.#followed === missing.url.href) return;
    this.#followed = missing.url.href;
    await this.events.follow(missing.url);
  }
  #followed: string | undefined;
  #watched = false;

  /** A guest's tab is not on the party's video, which may still be unknown. */
  get #elsewhere(): boolean {
    return !this.party.isHost && !isSameVideo(this.party.video?.url, this.page?.url);
  }

  #onPlayer(message: Exclude<FromPlayer, { type: 'frame' }>): void {
    if (message.type === 'presence') {
      this.party.setPresence(this.#elsewhere ? 'no-video' : message.presence);
    }
    if (message.type === 'local' && !this.#elsewhere) {
      this.party.setPlayback(message.playback);
    }
    if (message.type === 'blocked') this.blocked = message.blocked;
    if (message.type === 'drift') this.driftMs = message.driftMs;
    this.events.onChange();
  }

  #pushTarget(): void {
    const { target } = this.party;
    if (!this.#playerActive || !target || this.#elsewhere) return;
    this.tab.send({
      type: 'target',
      canControl: this.party.canControl,
      target: {
        playback: target.playback,
        atMs: target.atMs,
        seq: target.seq,
        held: target.waitingFor.length > 0,
      },
    });
  }
}
