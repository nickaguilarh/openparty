import {
  CallError,
  type CallProblem,
  type CaptureSource,
  type Link,
  LinkMonitor,
  ownCapture,
  type TransportProblem,
} from '@openparty/p2p';
import { decodeInvite, type Profile, type Reaction } from '@openparty/protocol';
import { type Browser, browser } from 'wxt/browser';
import { listDevices } from '../devices.ts';
import {
  type DeviceKind,
  type EndReason,
  type FromUi,
  fromUiSchema,
  type PartyView,
  PLAYER_PORT,
  POPUP_PORT,
  REACTIONS_PORT,
  SIDEBAR_PORT,
  STICKER_MS,
  type ToReactions,
} from '../messages.ts';
import { type Boot, errand, type News } from '../requests.ts';
import type { Settings } from '../settings.ts';
import { readableColor } from '../ui/people.ts';
import { Controller, type Surroundings } from './controller.ts';
import { HopSender } from './hop.ts';
import { PageCapture } from './page-capture.ts';
import { SpeechDetector } from './speech.ts';
import { Stage } from './stage.ts';
import { UiPort } from './ui-port.ts';
import { connectionReport, describePeople, describeStatus, hasFailed } from './view.ts';
import { Voices } from './voices.ts';

type Port = Browser.runtime.Port;

const LINK_CHECK_MS = 3000;
/** How long someone who closed the video tab has to come back before leaving the party. */
export const AWAY_MS = 30_000;
/**
 * How long the call goes on without the chat on a page, which is what shows that the camera is
 * on. A reload takes a few seconds.
 */
export const UNSEEN_MS = 20_000;
/** A browser that cannot ask for permission here may also never answer. */
const CAPTURE_MS = 10_000;
export const CAMERA = 'camera:';

/** Opens devices here, where the browser can. */
const directCapture: CaptureSource = {
  ...ownCapture,
  open: async (constraints) => {
    const opening = ownCapture.open(constraints);
    let late = false;
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => {
        late = true;
        reject(new DOMException('', 'NotAllowedError'));
      }, CAPTURE_MS);
    });
    void opening.then(
      (stream) => late && ownCapture.close(stream),
      () => {},
    );
    return Promise.race([opening, timeout]);
  },
};

/** Runs the party in the offscreen document, and shows it to the pages that connect. */
export class PartyService {
  #controller: Controller | undefined;
  #boot: Boot | undefined;
  #tabId: number | undefined;
  #reply: string | undefined;
  #problem: TransportProblem | undefined;
  /** How many were here when a connection last failed; details show until one more arrives. */
  #troubled: number | undefined;
  #alone: boolean | undefined;
  #ready = false;

  #uis = new Set<UiPort>();
  /** The chat over the video, and the layer where reactions float. */
  #sidebar: UiPort | undefined;
  #rain: Port | undefined;
  #awayTimer: ReturnType<typeof setTimeout> | undefined;
  #unseenTimer: ReturnType<typeof setTimeout> | undefined;
  #drawing = false;

  readonly #voices = new Voices(
    document.body,
    (id, player) => void this.#restoreVolume(id, player),
  );
  readonly #speech = new SpeechDetector((speaking) => {
    this.#speaking = speaking;
    const own = this.#controller?.party.selfId;
    this.#controller?.setSpeaking([...speaking].some((id) => id !== own));
    this.draw();
  });
  #speaking = new Set<string>();
  readonly #stage = new Stage();
  #shown: readonly string[] = [];
  readonly #monitor = new LinkMonitor();
  #links = new Map<string, Link>();
  /** The last reaction of each person, while it shows on them. */
  #reactions = new Map<string, { emoji: Reaction; key: string }>();
  #reactionCount = 0;

  #media: 'direct' | 'hop' = 'direct';
  readonly #pageCapture = new PageCapture();
  /** Cameras on their way to a chat that cannot take them from here. */
  #hops = new Map<string, HopSender>();
  #callProblem: PartyView['call']['problem'];
  /** The person wants it on. While the page loads again the camera itself stops for a moment. */
  #cameraOn = false;
  #pushToTalk = false;
  #chosen: { [kind in DeviceKind]?: string } = {};
  #live = false;

  constructor() {
    setInterval(() => void this.#checkLinks(), LINK_CHECK_MS);
  }

  /** The cameras on screen, for a chat that can take them from here. */
  get cameras(): ReadonlyMap<string, MediaStream> {
    const cameras = new Map<string, MediaStream>();
    if (!this.#controller) return cameras;
    const { party, call } = this.#controller;
    for (const { id, call: status } of party.members) {
      const own = id === party.selfId;
      const camera = own ? call.camera : status.camera ? call.remote.get(id)?.camera : undefined;
      if (camera) cameras.set(id, camera);
    }
    return cameras;
  }

  /** Whether a microphone or camera is open. Read by the automated tests. */
  get capturing(): boolean {
    const { microphone, camera } = this.#controller?.call ?? {};
    return [microphone, camera].some((stream) =>
      stream?.getTracks().some(({ readyState }) => readyState === 'live'),
    );
  }

  // Starting and ending

  async start(boot: Boot): Promise<void> {
    const { session, profile } = boot;
    this.#boot = boot;
    this.#tabId = session.tabId;
    if (!profile) return this.#end('code');
    try {
      this.#controller = await this.#connect(boot, profile);
    } catch (error) {
      console.error('[OpenParty]', error);
      return this.#end('code');
    }
    this.#controller.hasTab = this.#tabId !== undefined;
    // They may have connected before we knew any of it.
    for (const ui of this.#uis) this.#sendSettings(ui);
    this.draw();
    await errand({ type: 'attach' });
  }

  async #connect({ session }: Boot, profile: Profile): Promise<Controller> {
    const around = this.#surroundings(profile);
    if (session.role === 'host' && !session.invite) {
      return session.mode === 'manual'
        ? Controller.hostWithCodes(around)
        : Controller.hostWithRelays(around);
    }
    const code = session.invite ?? '';
    const invite = await decodeInvite(code);
    if (invite?.kind === 'relay') {
      const identity = session.alone ? session.identity : undefined;
      return Controller.joinWithRelays(invite, around, identity);
    }
    const { controller, reply } = await Controller.joinWithCode(code, around);
    this.#reply = reply;
    // It worked once and never will again.
    this.#remember({ invite: '' });
    return controller;
  }

  #surroundings(profile: Profile): Surroundings {
    const settings = this.#boot?.settings as Settings;
    return {
      profile,
      settings,
      loadSettings: async () => (await errand({ type: 'boot' }))?.settings ?? settings,
      follow: (url) => errand({ type: 'follow', url: url.href }),
      capture: {
        open: (constraints) => this.#capture.open(constraints),
        mute: (stream, muted) => this.#capture.mute(stream, muted),
        close: (stream) => this.#capture.close(stream),
      },
      onChange: () => this.draw(),
      onReaction: (reaction) => this.#react(reaction),
      onProblem: (problem) => this.#fail(problem),
      onEnded: (reason) => void this.#end(reason),
      onInvite: (invite, identity) => this.#remember({ invite, ...(identity ? { identity } : {}) }),
    };
  }

  get #capture(): CaptureSource {
    return this.#media === 'hop' ? this.#pageCapture : directCapture;
  }

  /** Keeps in the session what coming back would need. */
  #remember(change: Extract<Parameters<typeof errand>[0], { type: 'session' }>['change']): void {
    const id = this.#boot?.session.id;
    if (id) void errand({ type: 'session', id, change });
  }

  async #end(reason: EndReason): Promise<void> {
    const id = this.#boot?.session.id ?? '';
    const controller = this.#controller;
    this.#controller = undefined;
    clearTimeout(this.#awayTimer);
    clearTimeout(this.#unseenTimer);
    for (const ui of this.#uis) ui.send({ type: 'ended', reason });
    controller?.tab.end(reason !== 'left' && reason !== 'away');
    this.#rain?.disconnect();
    this.#speech.close();
    this.#voices.update(new Map(), new Set());
    await controller?.leave();
    // This closes the page we are in.
    await errand({ type: 'ended', id, away: reason === 'away' });
  }

  /** The browser is closing this page: tells the others at once. */
  quit(): void {
    void this.#controller?.leave();
  }

  /** Starts over with the same invite. */
  async #retry(): Promise<void> {
    const failed = this.#controller;
    if (!failed || failed.mode === 'manual') return;
    this.#controller = undefined;
    this.#problem = undefined;
    this.#troubled = undefined;
    failed.tab.end();
    await failed.leave();
    const boot = await errand({ type: 'boot' });
    if (boot) await this.start(boot);
  }

  #fail(problem: TransportProblem): void {
    const people = this.#controller?.party.members.length ?? 0;
    // A relay that stops answering is not a problem while our own party works.
    if (problem === 'relay-failed' && people > 1) return;
    this.#problem = problem;
    this.#troubled = people;
    this.draw();
  }

  // The video tab

  onNews(news: News): void {
    const controller = this.#controller;
    if (news.type === 'page') {
      if (news.usable || !controller) return;
      controller.losePage();
      // There will be no chat to show that the camera is on.
      if (!this.#sidebar) controller.call.leave();
      return;
    }
    if (news.tabId !== undefined && news.tabId === this.#tabId) {
      controller?.sharePage();
      return;
    }
    this.#tabId = news.tabId;
    clearTimeout(this.#awayTimer);
    if (controller) {
      controller.hasTab = news.tabId !== undefined;
      controller.tab.end();
    }
    if (news.tabId !== undefined) return;
    this.#loseSidebar();
    controller?.call.leave();
    controller?.losePage();
    this.#awayTimer = setTimeout(() => void this.#end('away'), AWAY_MS);
  }

  /** Ports are only taken from our own pages and from the script in the party's tab. */
  accept(port: Port): void {
    if (!this.#take(port)) port.disconnect();
  }

  #take(port: Port): boolean {
    const { tab, id, url } = port.sender ?? {};
    if (id !== browser.runtime.id) return false;
    const page = url && URL.canParse(url) ? new URL(url) : undefined;
    const ours = page?.protocol === location.protocol;
    if (port.name === POPUP_PORT && ours && page.pathname === '/popup.html') {
      this.#acceptUi(port, true);
      return true;
    }
    if (!this.#controller || tab?.id === undefined || tab.id !== this.#tabId) return false;
    if (port.name === PLAYER_PORT) {
      this.#controller.tab.accept(port);
      return true;
    }
    if (!ours) return false;
    if (port.name === SIDEBAR_PORT) {
      this.#acceptUi(port, false);
      return true;
    }
    if (port.name !== REACTIONS_PORT) return false;
    this.#rain = port;
    port.onDisconnect.addListener(() => {
      if (this.#rain === port) this.#rain = undefined;
    });
    return true;
  }

  #acceptUi(port: Port, isPopup: boolean): void {
    const ui = new UiPort(port, isPopup);
    this.#uis.add(ui);
    if (!isPopup) {
      // The new page can arrive before we hear that the old one is gone.
      if (this.#sidebar) this.#dropSidebar();
      this.#sidebar = ui;
      clearTimeout(this.#unseenTimer);
    }
    port.onMessage.addListener((raw: unknown) => {
      const message = fromUiSchema.safeParse(raw).data;
      if (message && this.#uis.has(ui)) void this.#onUi(ui, message);
    });
    port.onDisconnect.addListener(() => {
      this.#uis.delete(ui);
      if (this.#sidebar === ui) this.#loseSidebar();
    });
    this.#sendSettings(ui);
    this.draw();
  }

  #dropSidebar(): void {
    this.#sidebar = undefined;
    this.#pageCapture.connect(undefined);
    this.#closeHops();
    this.#talk(false);
  }

  #loseSidebar(): void {
    this.#dropSidebar();
    clearTimeout(this.#unseenTimer);
    this.#unseenTimer = setTimeout(() => this.#controller?.call.leave(), UNSEEN_MS);
  }

  // Requests from the interface

  async #onUi(ui: UiPort, message: FromUi): Promise<void> {
    const controller = this.#controller;
    if (!controller) return;
    const { party, call } = controller;
    switch (message.type) {
      case 'hello':
        return this.#greet(ui, message.media);
      case 'chat':
        party.sendChat(message.text);
        return this.draw();
      case 'reaction':
        return party.sendReaction(message.emoji);
      case 'continue':
        return party.continueAnyway();
      case 'share':
        return controller.sharePage();
      case 'mic':
      case 'camera':
        return this.#toggle(message.type === 'mic' ? 'microphone' : 'camera');
      case 'hangUp':
        return call.leave();
      case 'pushToTalk':
        this.#pushToTalk = message.on;
        call.setMuted(message.on);
        return this.draw();
      case 'talk':
        return this.#talk(message.on);
      case 'devices':
        return this.#listDevices(ui);
      case 'chooseDevice':
        return this.#choose(message.kind, message.id);
      case 'volume':
        return this.#setVolume(message.person, message.volume, message.save);
      case 'mute': {
        const player = this.#voices.get(message.person);
        if (player) player.muted = message.muted;
        return this.draw();
      }
      case 'remove':
        return party.remove(message.person, controller.mode === 'relay');
      case 'control':
        return party.setControl(message.mode);
      case 'createCode':
        if (controller.mode !== 'manual') return;
        return ui.send({ type: 'code', code: await controller.createGuestCode() });
      case 'acceptReply':
        return this.#acceptReply(ui, message.code);
      case 'settings': {
        const settings = await errand({ type: 'settings', change: message.change });
        if (settings) {
          if (this.#boot) this.#boot.settings = settings;
          controller.updateSettings(settings);
        }
        for (const each of this.#uis) this.#sendSettings(each, each === ui && !settings);
        return this.draw();
      }
      case 'profile':
        await errand({ type: 'profile', profile: message.profile });
        if (this.#boot) this.#boot.profile = message.profile;
        party.setProfile(message.profile);
        for (const each of this.#uis) this.#sendSettings(each);
        return;
      case 'log':
        ui.log = message.on;
        return this.draw();
      case 'retry':
        return this.#retry();
      case 'leave':
        return this.#end('left');
      case 'signal':
        if (ui !== this.#sidebar) return;
        if (message.channel.startsWith(CAMERA)) {
          const id = message.channel.slice(CAMERA.length);
          return this.#hops.get(id)?.receive(message.signal);
        }
        return this.#pageCapture.signal(message.channel, message.signal);
      case 'captureEnded':
        // Unplugged, or stopped from the browser. The microphone does not matter here.
        if (ui === this.#sidebar && this.#pageCapture.isCamera(message.channel)) {
          this.#cameraOn = false;
        }
        if (ui === this.#sidebar) this.#pageCapture.receive(message);
        return;
      case 'captureFailed':
      case 'found':
        if (ui === this.#sidebar) this.#pageCapture.receive(message);
    }
  }

  #sendSettings(ui: UiPort, invalid = false): void {
    if (!this.#boot) return;
    const { settings, profile } = this.#boot;
    ui.send({ type: 'settings', settings, profile, ...(invalid ? { invalid } : {}) });
  }

  async #acceptReply(ui: UiPort, code: string): Promise<void> {
    try {
      await this.#controller?.acceptReply(code);
      ui.send({ type: 'replied' });
    } catch (error) {
      const known = ['code-already-used', 'room-full'] as const;
      const reason = known.find((each) => error instanceof Error && error.message === each);
      ui.send({ type: 'replied', error: reason ?? 'invalid-code' });
    }
  }

  // Call

  /** The chat over the video is ready, perhaps after its page was loaded again. */
  async #greet(ui: UiPort, media: 'direct' | 'hop'): Promise<void> {
    // Safari delivers twice what a page says right after connecting.
    if (ui !== this.#sidebar || ui.greeted) return;
    ui.greeted = true;
    this.#media = media;
    if (media === 'hop') this.#pageCapture.connect((message) => ui.send(message));
    this.draw();
    const { call } = this.#controller ?? {};
    // The old page took the microphone and camera with it.
    if (media === 'direct' || !call?.status.inCall) return;
    if (!(await this.#attempt(() => call.switchMicrophone(this.#chosen.microphone)))) {
      // The page can be replaced again meanwhile, and then the next one takes over.
      if (ui === this.#sidebar) call.leave();
      return;
    }
    if (this.#cameraOn)
      await this.#attempt(async () => {
        await call.setCamera(false);
        await call.setCamera(true, this.#chosen.camera);
      });
  }

  /** One press at a time: a second one means something else once the first has worked. */
  #toggle(device: DeviceKind): Promise<void> {
    this.#toggling = this.#toggling.then(() => this.#toggleNow(device));
    return this.#toggling;
  }
  #toggling: Promise<void> = Promise.resolve();

  async #toggleNow(device: DeviceKind): Promise<void> {
    const { call, party } = this.#controller ?? {};
    if (!call || !party?.ready) return;
    const { inCall, mic, camera } = call.status;
    if (!this.#sidebar) {
      this.#callProblem = 'no-page';
      return this.draw();
    }
    if (inCall && device === 'microphone') return call.setMuted(mic);
    if (!inCall) this.#cameraOn = false;
    const joined = inCall || (await this.#attempt(() => call.join(this.#chosen.microphone)));
    if (!inCall && this.#pushToTalk) call.setMuted(true);
    if (joined && device === 'camera') {
      await this.#attempt(() => call.setCamera(!camera, this.#chosen.camera));
      this.#cameraOn = call.status.camera;
    }
  }

  /** `false` when it failed, after keeping the reason to show it. */
  async #attempt(action: () => Promise<void>): Promise<boolean> {
    let problem: CallProblem | undefined;
    try {
      await action();
    } catch (error) {
      problem = error instanceof CallError ? error.problem : 'failed';
    }
    this.#callProblem = problem;
    this.draw();
    return problem === undefined;
  }

  #talk(on: boolean): void {
    if (this.#pushToTalk) this.#controller?.call.setMuted(!on);
  }

  async #choose(kind: DeviceKind, id: string): Promise<void> {
    this.#chosen[kind] = id;
    const { call } = this.#controller ?? {};
    if (!call) return;
    await this.#attempt(() =>
      kind === 'microphone' ? call.switchMicrophone(id) : call.switchCamera(id),
    );
  }

  async #listDevices(ui: UiPort): Promise<void> {
    const devices = this.#media === 'hop' ? await this.#pageCapture.devices() : await listDevices();
    const { microphone, camera } = this.#controller?.call ?? {};
    const current = (stream: MediaStream | undefined, kind: DeviceKind) =>
      (this.#media === 'direct' && stream?.getTracks()[0]?.getSettings().deviceId) ||
      this.#chosen[kind];
    const [mic, cam] = [current(microphone, 'microphone'), current(camera, 'camera')];
    ui.send({
      type: 'devices',
      devices,
      ...(mic ? { microphone: mic } : {}),
      ...(cam ? { camera: cam } : {}),
    });
  }

  // People

  #nameOf(id: string): string | undefined {
    return this.#controller?.party.members.find((member) => member.id === id)?.profile?.nickname;
  }

  async #restoreVolume(id: string, player: HTMLAudioElement): Promise<void> {
    const name = this.#nameOf(id);
    const volume = name && (await errand({ type: 'volume', name }));
    if (typeof volume !== 'number') return;
    player.volume = volume;
    this.draw();
  }

  #setVolume(id: string, volume: number, save: boolean): void {
    const player = this.#voices.get(id);
    if (!player) return;
    player.volume = volume;
    const name = this.#nameOf(id);
    if (save && name) void errand({ type: 'saveVolume', name, volume });
    this.draw();
  }

  /** Shows a reaction over the video and on the person who sent it. Silent everywhere. */
  #react({ from, emoji }: { from: string; emoji: Reaction }): void {
    const { party } = this.#controller ?? {};
    const member = party?.members.find(({ id }) => id === from);
    if (!party || !member) return;
    const key = String(++this.#reactionCount);
    this.#reactions.set(from, { emoji, key });
    setTimeout(() => {
      if (this.#reactions.get(from)?.key !== key) return;
      this.#reactions.delete(from);
      this.draw();
    }, STICKER_MS);
    const person = this.#people().find(({ id }) => id === from);
    const message: ToReactions = {
      emoji,
      name: person?.self ? '' : (person?.name ?? ''),
      color: person?.color ?? readableColor(undefined),
    };
    this.#rain?.postMessage(message);
    this.draw();
  }

  async #checkLinks(): Promise<void> {
    if (!this.#controller) return;
    const { party } = this.#controller;
    const peers = party.members.map(({ id }) => id).filter((id) => id !== party.selfId);
    this.#links = await this.#monitor.read(party.transport, peers);
    this.draw();
  }

  #people() {
    if (!this.#controller) return [];
    return describePeople(this.#controller, {
      links: this.#links,
      shown: this.#shown,
      speaking: this.#speaking,
      reactions: this.#reactions,
      soundOf: (id) => {
        const player = this.#voices.get(id);
        return player && { volume: player.volume, muted: player.muted };
      },
    });
  }

  // Showing it

  /** Several changes in a row cause one update. */
  draw(): void {
    if (this.#drawing) return;
    this.#drawing = true;
    queueMicrotask(() => {
      this.#drawing = false;
      this.#draw();
    });
  }

  #draw(): void {
    const controller = this.#controller;
    if (!controller) return;
    const { party, call } = controller;
    const here = party.members.length;
    const entered = party.ready && !this.#ready;
    this.#ready = party.ready;
    if (party.ready && (entered || here > 1)) this.#problem = undefined;
    if (this.#troubled !== undefined && here > this.#troubled) this.#troubled = undefined;
    const alone = here === 1;
    if (party.ready && alone !== this.#alone) {
      this.#alone = alone;
      this.#remember({ alone });
    }
    this.#rememberVideo();
    this.#updateMedia(controller);

    const view = this.#view(controller);
    const faces = Object.fromEntries(
      party.members.flatMap(({ id, profile }) => (profile?.avatar ? [[id, profile.avatar]] : [])),
    );
    const report = [...this.#uis].some((ui) => ui.log)
      ? connectionReport(controller, this.#links)
      : '';
    for (const ui of this.#uis) {
      ui.show(view, faces, party.chat);
      if (ui.log) ui.update({ type: 'log', text: report });
    }
    const { mic, camera } = call.status;
    if ((mic || camera) !== this.#live) {
      this.#live = mic || camera;
      void errand({ type: 'live', on: this.#live });
    }
  }

  #video = '';
  /** So the popup can say what the party watches, and open it again. */
  #rememberVideo(): void {
    const { video } = this.#controller?.party ?? {};
    const key = JSON.stringify(video);
    if (!video || key === this.#video) return;
    this.#video = key;
    this.#remember({ video });
  }

  /** Voices, who is speaking, and which cameras are on screen. */
  #updateMedia({ party, call }: Controller): void {
    const voices = new Map<string, MediaStream>();
    for (const [id, { voice }] of call.remote) if (voice) voices.set(id, voice);
    this.#voices.update(voices, new Set(party.members.map(({ id }) => id)));
    if (call.microphone && call.status.mic) voices.set(party.selfId, call.microphone);
    this.#speech.update(voices);

    const { cameras } = this;
    this.#shown = this.#stage.pick(
      [...cameras.keys()],
      this.#speaking,
      party.selfId,
      performance.now(),
    );
    if (this.#media === 'hop') this.#sendCameras(cameras, party.selfId);
  }

  /** The chat already has our own camera there: it opened it. */
  #sendCameras(cameras: ReadonlyMap<string, MediaStream>, self: string): void {
    const ui = this.#sidebar;
    const wanted = new Map(
      this.#shown.flatMap((id) => {
        const stream = id === self ? undefined : cameras.get(id);
        return stream ? [[id, stream] as const] : [];
      }),
    );
    for (const [id, hop] of this.#hops) {
      if (ui && wanted.get(id) === hop.stream) continue;
      hop.close();
      this.#hops.delete(id);
      ui?.send({ type: 'release', channel: `${CAMERA}${id}` });
    }
    if (!ui) return;
    for (const [id, stream] of wanted) {
      if (this.#hops.has(id)) continue;
      const channel = `${CAMERA}${id}`;
      const hop = new HopSender(stream, (signal) => ui.send({ type: 'signal', channel, signal }));
      this.#hops.set(id, hop);
    }
  }

  #closeHops(): void {
    for (const hop of this.#hops.values()) hop.close();
    this.#hops.clear();
  }

  #view(controller: Controller): PartyView {
    const { party, call, mode, invite, missingVideo } = controller;
    const status = describeStatus(controller, this.#problem, this.#reply !== undefined);
    const failed = hasFailed(controller, this.#problem);
    const { joinPage } = this.#boot?.settings ?? {};
    const code = invite && (joinPage ? `${joinPage}#${invite}` : invite);
    return {
      mode,
      ready: party.ready && !failed,
      isHost: party.isHost,
      status,
      canContinue: status.kind === 'waiting' && party.canControl,
      people: this.#people(),
      control: party.control,
      ...(code ? { invite: code } : {}),
      ...(this.#reply ? { reply: this.#reply } : {}),
      ...(missingVideo
        ? { missing: { url: missingVideo.url.href, title: missingVideo.title } }
        : {}),
      call: {
        ...call.status,
        pushToTalk: this.#pushToTalk,
        ...(this.#callProblem ? { problem: this.#callProblem } : {}),
      },
      ...(this.#problem ? { problem: this.#problem } : {}),
      troubled: failed || controller.retries.current > 0 || this.#troubled !== undefined,
    };
  }
}
