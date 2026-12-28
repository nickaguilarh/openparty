import {
  Call,
  createIdentity,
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
  type RelayInvite,
  randomToken,
} from '@openparty/protocol';
import { isSameVideo, parseWebUrl, siteFor } from '../adapters/registry.ts';
import type { MessageKey } from '../i18n.ts';
import type { FromPlayer } from '../messages.ts';
import { loadSettings, type Settings, toNetworkConfig } from '../settings.ts';
import { VideoTab } from './video-tab.ts';

type Identity = Awaited<ReturnType<typeof createIdentity>>;
export type EndReason = 'removed' | 'version' | 'full' | 'left';

export interface ControllerEvents {
  onChange: () => void;
  onProblem: (problem: TransportProblem) => void;
  onEnded: (reason: EndReason) => void;
}

/** Joins the party, the call and the video tab together. */
export class Controller {
  party!: Party;
  call!: Call;
  readonly tab: VideoTab;
  invite: string | undefined;
  blocked = false;
  driftMs = 0;
  /** What the video tab shows now. */
  page: { url: string; title: string } | undefined;

  #identity: Identity | undefined;
  #playerActive = false;

  private constructor(
    readonly mode: 'relay' | 'manual',
    private settings: Settings,
    private readonly events: ControllerEvents,
  ) {
    this.tab = new VideoTab({
      onPage: (page) => this.#onPage(page),
      onMessage: (message) => this.#onPlayer(message),
      onActive: (active) => {
        this.#playerActive = active;
        if (!active) this.party.setPresence('no-video');
        if (active && this.party.isHost && !this.party.target) this.tab.send({ type: 'lead' });
        this.#pushTarget();
      },
      onClosed: () => {
        this.page = undefined;
        this.#playerActive = false;
        this.party.setPresence('no-video');
        this.events.onChange();
      },
    });
  }

  static async hostWithRelays(profile: Profile, events: ControllerEvents): Promise<Controller> {
    const controller = new Controller('relay', await loadSettings(), events);
    const identity = await createIdentity();
    controller.#identity = identity;
    const room = { room: randomToken(), password: randomToken() };
    await controller.#setInvite({ kind: 'relay', ...room, hostId: identity.userId });
    controller.#start(controller.#relayTransport(room), profile);
    return controller;
  }

  static async joinWithRelays(
    invite: RelayInvite,
    profile: Profile,
    events: ControllerEvents,
  ): Promise<Controller> {
    const controller = new Controller('relay', await loadSettings(), events);
    controller.#identity = await createIdentity();
    await controller.#setInvite(invite);
    controller.#start(controller.#relayTransport(invite), profile, invite.hostId);
    return controller;
  }

  static async hostWithCodes(profile: Profile, events: ControllerEvents): Promise<Controller> {
    const controller = new Controller('manual', await loadSettings(), events);
    controller.#start(new ManualTransport(toNetworkConfig(controller.settings)), profile);
    return controller;
  }

  /** Returns the reply code to send back to the host. */
  static async joinWithCode(
    code: string,
    profile: Profile,
    events: ControllerEvents,
  ): Promise<{ controller: Controller; reply: string }> {
    const offer = await decodeInvite(code);
    if (offer?.kind !== 'offer') throw new Error('invalid-code');
    const controller = new Controller('manual', await loadSettings(), events);
    const transport = new ManualTransport(toNetworkConfig(controller.settings));
    try {
      const reply = await encodeInvite(await transport.acceptOffer(offer));
      controller.#start(transport, profile, offer.from);
      return { controller, reply };
    } catch (error) {
      await transport.close();
      controller.tab.close();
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

  /** The shared video, when our tab is showing something else. */
  get missingVideo(): { url: URL; title: string } | undefined {
    const video = this.party.video;
    if (!video || this.party.isHost || isSameVideo(video.url, this.page?.url)) return undefined;
    const url = parseWebUrl(video.url);
    return url && { url, title: video.title };
  }

  async openSharedVideo(): Promise<void> {
    const missing = this.missingVideo;
    if (missing) await this.tab.open(missing.url);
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
    this.call.close();
    this.tab.close();
    await this.party.leave();
  }

  #start(transport: Transport, profile: Profile, hostId?: string): void {
    this.#watch(transport);
    this.party = new Party({ transport, profile, ...(hostId ? { hostId } : {}) });
    this.call = new Call(this.party);
    this.call.on('change', this.events.onChange);
    this.party.on('chat', this.events.onChange);
    this.party.on('target', () => {
      this.#pushTarget();
      this.events.onChange();
    });
    this.party.on('change', () => {
      void this.#followVideo();
      this.#pushTarget();
      this.events.onChange();
    });
    this.party.on('ended', (reason) => {
      void this.leave();
      this.events.onEnded(reason);
    });
    this.party.on('rekey', (room) => void this.#changeRoom(room));
  }

  #watch(transport: Transport): void {
    transport.on('problem', this.events.onProblem);
  }

  #manual(): ManualTransport {
    const { transport } = this.party;
    if (!(transport instanceof ManualTransport)) throw new Error('not-manual');
    return transport;
  }

  #relayTransport(room: { room: string; password: string }): RelayTransport {
    if (!this.#identity) throw new Error('no-identity');
    return new RelayTransport(room, this.#identity, toNetworkConfig(this.settings));
  }

  async #setInvite(invite: RelayInvite): Promise<void> {
    this.invite = await encodeInvite(invite);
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
      const video = { url: siteFor(url).shareUrl(url), title: page.title.slice(0, 300) };
      const shared = this.party.video;
      if (video.url !== shared?.url || video.title !== shared.title) this.party.setVideo(video);
      if (changed) this.tab.send({ type: 'lead' });
    }
    this.#pushTarget();
    this.events.onChange();
  }

  /** Moves a guest to the next episode, but only within a site they already allowed. */
  async #followVideo(): Promise<void> {
    const missing = this.missingVideo;
    const current = parseWebUrl(this.page?.url);
    if (!missing || !current || siteFor(current) !== siteFor(missing.url)) return;
    if (this.#followed === missing.url.href || !(await VideoTab.hasAccess(missing.url))) return;
    this.#followed = missing.url.href;
    await this.tab.open(missing.url);
  }
  #followed: string | undefined;

  #onPlayer(message: Exclude<FromPlayer, { type: 'frame' }>): void {
    if (message.type === 'presence') {
      this.party.setPresence(this.missingVideo ? 'no-video' : message.presence);
    }
    if (message.type === 'local' && !this.missingVideo) {
      this.party.setPlayback(message.playback);
    }
    if (message.type === 'blocked') this.blocked = message.blocked;
    if (message.type === 'drift') this.driftMs = message.driftMs;
    this.events.onChange();
  }

  #pushTarget(): void {
    const { target } = this.party;
    if (!this.#playerActive || !target || this.missingVideo) return;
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

export const problemText: Record<TransportProblem, MessageKey> = {
  'relay-failed': 'problemRelay',
  'connect-failed': 'problemConnect',
  'room-full': 'problemFull',
  'wrong-password': 'problemPassword',
};
