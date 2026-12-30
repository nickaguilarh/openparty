import {
  CallError,
  type Link,
  LinkMonitor,
  linkLevel,
  type Member,
  type TransportProblem,
} from '@openparty/p2p';
import { MAX_PEERS, type Reaction } from '@openparty/protocol';
import { type Browser, browser } from 'wxt/browser';
import { parseWebUrl } from '../adapters/registry.ts';
import { t } from '../i18n.ts';
import { onTabOffered } from '../launch.ts';
import {
  fromSidebarSchema,
  type PartyView,
  type PersonView,
  presenceText,
  REACTIONS_PORT,
  SIDEBAR_PORT,
  STICKER_MS,
  type ToReactions,
  type ToSidebar,
} from '../messages.ts';
import { loadSettings, saveSettings } from '../settings.ts';
import { $, h } from '../ui/dom.ts';
import { ChatList, connectChatForm, seatColors } from '../ui/people.ts';
import { reactionPicker } from '../ui/reactions.ts';
import { Row, type Seat } from '../ui/row.ts';
import type { Controller } from './controller.ts';
import { Floating } from './floating.ts';
import { Mirror } from './mirror.ts';
import { MAX_RETRIES } from './retries.ts';
import { errorMessage } from './setup.ts';
import { SpeechDetector } from './speech.ts';
import { Stage } from './stage.ts';
import { VideoTab } from './video-tab.ts';
import { Voices } from './voices.ts';
import { Volumes } from './volumes.ts';

const callText = {
  permission: 'callPermission',
  'no-device': 'callNoDevice',
  failed: 'callFailed',
} as const;

interface RoomActions {
  onLeave: () => void;
  onRetry: () => void;
}

/** What the lit screen says, and the one action it offers. */
interface Screen {
  text: string;
  detail?: string;
  action?: 'continue' | 'missing-open' | 'invite-copy';
}

/** For the connection report, which is read in English. */
const routeText = { direct: ', direct', turn: ', via TURN', unknown: '' };

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  if (hours > 0) parts.unshift(hours);
  return parts.map((part, index) => (index ? String(part).padStart(2, '0') : part)).join(':');
};

/** The screen shown during a party. */
/** How long friends are in the party before the window gets out of the way. */
const TUCK_MS = 3000;
const LINK_CHECK_MS = 3000;

export class Room {
  readonly #row: Row;
  readonly #volumes = new Volumes();
  readonly #voices = new Voices($('audio'), (id, player) => void this.#restoreVolume(id, player));
  readonly #floating: Floating;
  readonly #stage = new Stage();
  /** The picture lent to the chat over the video. */
  readonly #mirror: Mirror;
  readonly #chat = new ChatList($('chat'));
  readonly #speech: SpeechDetector;
  #speaking = new Set<string>();
  #sidebar: Browser.runtime.Port | undefined;
  #tucking: ReturnType<typeof setTimeout> | undefined;
  #tucked = false;
  /** How many were here when a connection last failed; details show until one more arrives. */
  #troubled: number | undefined;
  readonly #monitor = new LinkMonitor();
  #links = new Map<string, Link>();
  #linkTimer: ReturnType<typeof setInterval> | undefined;
  /** The layer over the video where reactions float. */
  #rain: Browser.runtime.Port | undefined;
  /** The last reaction of each person, while it shows on them. */
  #reactions = new Map<string, { emoji: Reaction; key: string }>();
  #reactionCount = 0;
  #lastView = '';
  #drawing = false;
  #talking = false;
  #problem: TransportProblem | undefined;
  /** The person whose options are open. */
  #selected: string | undefined;
  /** The host opened the codes panel for one more friend. */
  #inviting = false;
  #ready = false;
  /** Where the popup was last opened: the video of a host who has none yet. */
  #offered: { tabId: number; url: URL } | undefined;
  readonly #stopOffers = onTabOffered(({ tabId, tabUrl }) => {
    const url = parseWebUrl(tabUrl);
    this.#offered = url && { tabId, url };
    this.draw();
  });

  constructor(
    private readonly controller: Controller,
    private readonly reply: string | undefined,
    private readonly showNotice: (text: string) => void,
    actions: RoomActions,
  ) {
    $('setup').hidden = true;
    $('room').hidden = false;
    this.#row = new Row($('people'), {
      onSelect: (id) => this.#select(this.#selected === id ? undefined : id),
      onInvite: () => this.#invite(),
    });
    this.#floating = new Floating(
      {
        onMic: () => $(controller.call.status.inCall ? 'mic' : 'call-join').click(),
        onCamera: () => $('camera').click(),
        onReaction: (emoji) => controller.party.sendReaction(emoji),
      },
      () => this.draw(),
    );
    this.#mirror = new Mirror(this.#floating, (signal) => {
      const message: ToSidebar = { type: 'signal', signal };
      this.#sidebar?.postMessage(message);
    });
    this.#speech = new SpeechDetector((speaking) => {
      this.#speaking = speaking;
      const others = [...speaking].some((id) => id !== controller.party.selfId);
      controller.setSpeaking(others);
      this.draw();
    });
    this.#connectInvites();
    this.#connectPerson();
    this.#connectCall();
    this.#connectReactions();
    void this.#connectSettings();
    connectChatForm($<HTMLFormElement>('chat-form'), (text) => {
      controller.party.sendChat(text);
      this.draw();
    });
    $('chat').ariaLabel = t('chat');
    $('continue').addEventListener('click', () => controller.party.continueAnyway());
    $('leave').addEventListener('click', actions.onLeave);
    $('retry').addEventListener('click', actions.onRetry);
    $('connection').addEventListener('toggle', () => this.draw());
    $('connection-copy').addEventListener('click', async () => {
      await navigator.clipboard.writeText(this.#connectionReport());
      $('connection-copied').textContent = t('copied');
    });
    $('debug-copy').addEventListener('click', async () => {
      await navigator.clipboard.writeText(controller.log.join('\n'));
      $('announce').textContent = t('copied');
    });
    $('missing-open').addEventListener('click', () => this.#openShared());
    browser.runtime.onConnect.addListener(this.#onPageFrame);
    this.#linkTimer = setInterval(() => void this.#checkLinks(), LINK_CHECK_MS);
    this.draw();
  }

  /** Several changes in a row cause one redraw. */
  draw(): void {
    if (this.#drawing) return;
    this.#drawing = true;
    queueMicrotask(() => {
      this.#drawing = false;
      this.#draw();
    });
  }

  /** Remembers why connecting failed, to explain it while there is no party yet. */
  fail(problem: TransportProblem): void {
    this.#problem = problem;
    this.#troubled = this.controller.party.members.length;
    this.draw();
  }

  /** Shows a reaction over the video and on the person who sent it. Silent everywhere. */
  react({ from, emoji }: { from: string; emoji: Reaction }): void {
    const person = this.#people().find(({ id }) => id === from);
    if (!person) return;
    const key = String(++this.#reactionCount);
    this.#reactions.set(from, { emoji, key });
    setTimeout(() => {
      if (this.#reactions.get(from)?.key !== key) return;
      this.#reactions.delete(from);
      this.draw();
    }, STICKER_MS);
    const message: ToReactions = { emoji, name: person.name, color: person.color };
    this.#rain?.postMessage(message);
    $('announce').textContent = `${person.name} ${emoji}`;
    this.draw();
  }

  close(): void {
    clearTimeout(this.#tucking);
    clearInterval(this.#linkTimer);
    this.#stopOffers();
    this.#tucked = true;
    browser.runtime.onConnect.removeListener(this.#onPageFrame);
    this.#reactions.clear();
    this.#rain?.disconnect();
    this.#mirror.stop();
    this.#sidebar?.disconnect();
    // A redraw may still be queued, and nothing can be sent through a closed port.
    this.#sidebar = undefined;
    this.#floating.close();
    this.#speech.close();
    this.#row.update([]);
    this.#voices.update(new Map(), new Set());
    $<HTMLDialogElement>('settings').close();
  }

  async #checkLinks(): Promise<void> {
    const { party } = this.controller;
    const peers = party.members.map(({ id }) => id).filter((id) => id !== party.selfId);
    this.#links = await this.#monitor.read(party.transport, peers);
    this.draw();
  }

  #linkTo(member: Member): PersonView['link'] {
    const link = this.#links.get(member.id);
    if (!link) return undefined;
    const { rttMs, loss, height } = link;
    const together = this.controller.call.status.inCall && member.call.inCall;
    const video = member.call.camera ? (height ?? 'voice') : 'off';
    return {
      level: linkLevel(link),
      ms: rttMs,
      loss: Math.round(loss * 100),
      ...(together ? { video } : {}),
    };
  }

  #people(): PersonView[] {
    const { party } = this.controller;
    const names = party.members.map((member) => member.profile?.nickname.toLowerCase());
    const colors = seatColors(party.members.map((member) => member.profile?.color));
    return party.members.map((member, index) => {
      const name = member.profile?.nickname;
      const link = this.#linkTo(member);
      return {
        id: member.id,
        name: member.id === party.selfId ? t('you') : (name ?? t('connecting')),
        color: colors[index] ?? '',
        ...(member.profile?.avatar ? { avatar: member.profile.avatar } : {}),
        self: member.id === party.selfId,
        host: member.id === party.hostId,
        duplicateName:
          name !== undefined && names.filter((other) => other === name.toLowerCase()).length > 1,
        presence: member.presence,
        ...(link ? { link } : {}),
        ...(party.transport.viaRelays(member.id) ? { relayed: true } : {}),
      };
    });
  }

  /** Being without a camera matters once the video itself is fine. */
  #stateText({ presence, relayed }: PersonView): string {
    if (!relayed || presence !== 'ready') return t(presenceText[presence]);
    return t(this.controller.call.status.inCall ? 'cannotHearYou' : 'noCamera');
  }

  /** Said once we are in the call, where a missing friend would look like a fault. */
  #drawRelayNote(people: PersonView[]): void {
    const names = people.filter((person) => person.relayed).map((person) => person.name);
    const { inCall } = this.controller.call.status;
    $('relay-note').hidden = !inCall || names.length === 0 || this.#failed;
    if ($('relay-note').hidden) return;
    const text = t(names.length > 1 ? 'relayNoteMany' : 'relayNoteOne', names.join(', '));
    if ($('relay-note-text').textContent !== text) $('relay-note-text').textContent = text;
  }

  /** True when there is no party to show, only the reason why. */
  get #failed(): boolean {
    const { party, retries } = this.controller;
    if (retries.current) return false;
    const alone = party.members.length < 2;
    return (
      this.#problem !== undefined && (!party.ready || (alone && this.#problem !== 'connect-failed'))
    );
  }

  #screen(people: PersonView[]): Screen {
    const { party, blocked, page, mode, missingVideo } = this.controller;
    const names = (list: PersonView[]) => list.map((person) => person.name).join(', ');
    const waiting = people.filter((person) => party.target?.waitingFor.includes(person.id));
    if (this.#failed) return { text: t('statusFailed') };
    const { current } = this.controller.retries;
    if (current) {
      return { text: t('statusConnecting'), detail: t('retrying', current, MAX_RETRIES) };
    }
    if (!party.ready) {
      return this.reply
        ? { text: t('replyTitle'), detail: t('replyText') }
        : { text: t('statusConnecting') };
    }
    if (missingVideo) {
      const detail = t('partyWatches', missingVideo.title || missingVideo.url.hostname);
      return { text: t('statusMissing'), detail, action: 'missing-open' };
    }
    if (blocked) return { text: t('statusBlocked') };
    if (waiting.length > 0) {
      return {
        text: waiting.some((person) => person.self)
          ? t('statusWaitingYou')
          : t('statusWaiting', names(waiting)),
        detail: t('statusWaitingText'),
        ...(party.canControl ? { action: 'continue' } : {}),
      };
    }
    if (page && people.find((person) => person.self)?.presence === 'no-video') {
      return { text: t('statusNoVideo') };
    }
    const alone = people.length === 1;
    if (this.controller.needsTab) {
      const action = this.#offered ? 'missing-open' : alone && 'invite-copy';
      return {
        text: t('statusNoTab'),
        detail: t('statusNoTabText'),
        ...(action ? { action } : {}),
      };
    }
    if (alone) {
      return mode === 'manual'
        ? { text: t('statusManual'), detail: t('statusManualText') }
        : { text: t('statusAlone'), detail: t('inviteText'), action: 'invite-copy' };
    }
    const { playback } = party.target ?? {};
    const text = t(playback?.paused === false ? 'statusPlaying' : 'statusPaused');
    const notOpen = people.filter((person) => person.presence === 'no-video');
    if (notOpen.length > 0) return { text, detail: t('statusNotOpen', names(notOpen)) };
    if (!playback) return { text };
    return {
      text,
      detail: playback.paused
        ? t('statusPausedText', clock(playback.positionMs))
        : t('statusPlayingText'),
    };
  }

  #draw(): void {
    const { party, call, missingVideo, mode, driftMs } = this.controller;
    const people = this.#people();
    const entered = party.ready && !this.#ready;
    this.#ready = party.ready;
    if (party.ready && (entered || people.length > 1)) this.#problem = undefined;
    const screen = this.#screen(people);
    const failed = this.#failed;
    // Changing only what is different keeps screen readers from repeating it.
    if ($('status').textContent !== screen.text) $('status').textContent = screen.text;
    $('status-detail').textContent = screen.detail ?? '';
    for (const id of ['continue', 'missing-open', 'invite-copy']) {
      $(id).hidden = screen.action !== id;
    }
    if (missingVideo) $('missing-open').textContent = t('openVideo', missingVideo.url.hostname);
    else if (this.#offered) {
      $('missing-open').textContent = t('shareVideo', this.#offered.url.hostname);
    }
    // Read by the automated tests and useful when reporting a problem.
    document.body.dataset.drift = String(driftMs);
    document.body.dataset.ready = String(party.ready);
    document.body.dataset.host = String(party.isHost);

    const cameras = new Map<string, MediaStream>();
    for (const { id, call: status } of party.members) {
      const camera =
        id === party.selfId ? call.camera : status.camera ? call.remote.get(id)?.camera : undefined;
      if (camera) cameras.set(id, camera);
    }
    const shown = this.#stage.pick(
      [...cameras.keys()],
      this.#speaking,
      party.selfId,
      performance.now(),
    );
    const seats: Seat[] = people.map((person) => {
      return {
        person,
        state: this.#stateText(person),
        camera: shown.includes(person.id) ? cameras.get(person.id) : undefined,
        speaking: this.#speaking.has(person.id),
        reaction: this.#reactions.get(person.id),
      };
    });
    const canInvite = party.ready && !failed && (mode === 'relay' || party.isHost);
    // A row of four, then one free seat at a time.
    const free = Math.min(MAX_PEERS - people.length, Math.max(1, 4 - people.length));
    this.#row.update(
      seats,
      canInvite ? free : 0,
      t(mode === 'relay' ? 'copyInvite' : 'inviteTitle'),
    );
    $('people').ariaLabel = t('people', people.length, MAX_PEERS);

    const voices = new Map<string, MediaStream>();
    for (const [id, { voice }] of call.remote) if (voice) voices.set(id, voice);
    this.#voices.update(voices, new Set(people.map((person) => person.id)));
    if (call.microphone && call.status.mic) voices.set(party.selfId, call.microphone);
    this.#speech.update(voices);

    this.#chat.update(party.chat, people);
    this.#drawPerson(people);
    this.#drawRelayNote(people);
    const alone = people.length === 1;
    const showCodes = mode === 'manual' && party.isHost && (alone || this.#inviting);
    $('invite-manual').hidden = !showCodes;
    $('reply').hidden = !this.reply || party.ready || failed;
    $('conversation').hidden = failed || !party.ready || showCodes;
    $('failed').hidden = !failed;
    this.#drawDebug(people.length, failed);
    this.#drawConnection();
    $('control-row').hidden = !party.isHost;
    $<HTMLInputElement>('host-only').checked = party.control === 'host';
    this.#drawCall();
    const status = { text: screen.text, canContinue: screen.action === 'continue' };
    this.#floating.update({
      seats,
      notice: party.target?.waitingFor.length ? screen.text : undefined,
      message: party.chat.at(-1),
      call: call.status,
      shown,
    });
    const { inCall, mic, camera } = call.status;
    const ready = party.ready && !this.#failed;
    this.#updateSidebar({
      people: people.map((person) =>
        shown.includes(person.id) ? { ...person, camera: true } : person,
      ),
      chat: party.chat,
      status,
      call: { ready, inCall, mic, camera },
    });
    this.#tuckAway();
  }

  #drawDebug(here: number, failed: boolean): void {
    if (this.#troubled !== undefined && here > this.#troubled) this.#troubled = undefined;
    const { log, retries } = this.controller;
    $('debug').hidden = !(failed || retries.current || this.#troubled !== undefined);
    const text = log.join('\n');
    if ($('debug-log').textContent === text) return;
    $('debug-log').textContent = text;
    $('debug-log').scrollTop = $('debug-log').scrollHeight;
  }

  /** Everything about the connection, always at hand in the settings. */
  #drawConnection(): void {
    if (!$<HTMLDetailsElement>('connection').open) return;
    const text = this.#connectionReport();
    if ($('connection-log').textContent !== text) $('connection-log').textContent = text;
  }

  /** Friends are numbered, so the report can be shared without their names. */
  #connectionReport(): string {
    const { party, network, log } = this.controller;
    const friends = party.members
      .filter(({ id }) => id !== party.selfId)
      .map(({ id }, index) => {
        const link = this.#links.get(id);
        const state = link
          ? `${link.rttMs} ms, ${Math.round(link.loss * 100)} % loss${routeText[link.route ?? 'unknown']}`
          : party.transport.viaRelays(id)
            ? 'through the relays, no camera or voice'
            : 'not measured yet';
        return `friend ${index + 1}: ${state}`;
      });
    return [network, ...party.transport.diagnostics(), ...friends, '', ...log].join('\n');
  }

  #drawCall(): void {
    const { inCall, mic, camera } = this.controller.call.status;
    $('call-join').hidden = inCall || !this.controller.party.ready || this.#failed;
    for (const id of ['mic', 'camera', 'call-leave', 'devices']) $(id).hidden = !inCall;
    $('call-bar').classList.toggle('single', !inCall);
    $('float').hidden = !Floating.supported || !this.controller.party.ready;
    $('mic').ariaPressed = String(mic);
    $('camera').ariaPressed = String(camera);
  }

  // One person's options

  #select(id: string | undefined): void {
    this.#selected = id;
    this.#drawPerson(this.#people());
    if (!id) return;
    $('person-close').focus();
    // With large cameras on, the options can open below the edge of the window.
    $('person').scrollIntoView({ block: 'nearest' });
  }

  #connectPerson(): void {
    const player = () => (this.#selected ? this.#voices.get(this.#selected) : undefined);
    const close = () => {
      const index = this.controller.party.members.findIndex(({ id }) => id === this.#selected);
      this.#select(undefined);
      document.querySelectorAll<HTMLElement>('#people button')[index]?.focus();
    };
    $('person-close').addEventListener('click', close);
    $('person').addEventListener('keydown', ({ key }) => {
      if (key === 'Escape') close();
    });
    $<HTMLInputElement>('volume').addEventListener('input', ({ target }) => {
      const audio = player();
      if (audio) audio.volume = Number((target as HTMLInputElement).value);
    });
    // Saved when the slider is let go, not at every step.
    $('volume').addEventListener('change', () => {
      const audio = player();
      const name = this.#selected && this.#nameOf(this.#selected);
      if (audio && name) void this.#volumes.set(name, audio.volume);
    });
    $('person-mute').addEventListener('click', () => {
      const audio = player();
      if (audio) audio.muted = !audio.muted;
      this.draw();
    });
    $('person-remove').addEventListener('click', () => {
      if (this.#selected) this.#remove(this.#selected);
    });
  }

  #nameOf(id: string): string | undefined {
    return this.controller.party.members.find((member) => member.id === id)?.profile?.nickname;
  }

  async #restoreVolume(id: string, player: HTMLAudioElement): Promise<void> {
    const name = this.#nameOf(id);
    const volume = name && (await this.#volumes.get(name));
    if (typeof volume !== 'number') return;
    player.volume = volume;
    this.draw();
  }

  #drawPerson(people: PersonView[]): void {
    const person = people.find(({ id }) => id === this.#selected);
    $('person').hidden = !person;
    if (!person) {
      this.#selected = undefined;
      return;
    }
    const audio = this.#voices.get(person.id);
    const notes = [
      person.host && t('host'),
      t(presenceText[person.presence]),
      person.relayed && t('relayedDetail'),
      person.duplicateName && t('sameName'),
    ];
    $('person-name').textContent = person.name;
    $('person-notes').textContent = `${notes.filter(Boolean).join('. ')}.`;
    $('person-sound').hidden = !audio;
    $('volume-label').textContent = t('volumeOf', person.name);
    $<HTMLInputElement>('volume').value = String(audio?.volume ?? 1);
    $('person-mute').hidden = !audio;
    $('person-mute').textContent = t(audio?.muted ? 'unmute' : 'mute', person.name);
    $('person-remove').hidden = person.self || !this.controller.party.isHost;
    $('person-remove').textContent = t('removeName', person.name);
  }

  // Invites

  /** A free seat was pressed. */
  #invite(): void {
    if (this.controller.mode === 'manual') {
      this.#inviting = !this.#inviting;
      this.#draw();
      if (!$('invite-manual').hidden) $('manual-create').focus();
      return;
    }
    void this.#copyInvite().then(() => {
      $('announce').textContent = t('inviteCopied');
      const names = document.querySelectorAll('#people .empty .name');
      for (const name of names) name.textContent = t('copied');
      setTimeout(() => {
        $('announce').textContent = '';
        for (const name of names) name.textContent = t('invite');
      }, 1500);
    });
  }

  async #copyInvite(): Promise<void> {
    const { joinPage } = await loadSettings();
    const code = this.controller.invite ?? '';
    await navigator.clipboard.writeText(joinPage ? `${joinPage}#${code}` : code);
  }

  #connectInvites(): void {
    const { controller, reply } = this;
    $<HTMLTextAreaElement>('reply-code').value = reply ?? '';
    this.#copyButton('reply-copy', () => navigator.clipboard.writeText(reply ?? ''));
    this.#copyButton('invite-copy', () => this.#copyInvite());
    const offer = $<HTMLTextAreaElement>('manual-offer');
    const answer = $<HTMLTextAreaElement>('manual-answer');
    this.#copyButton('manual-copy', () => navigator.clipboard.writeText(offer.value));
    this.#button('manual-create', async () => {
      offer.value = await controller.createGuestCode();
      answer.value = '';
      $('manual-steps').hidden = false;
      offer.select();
    });
    this.#button('manual-accept', async () => {
      try {
        await controller.acceptReply(answer.value);
        $('manual-steps').hidden = true;
        this.#inviting = false;
        this.draw();
        this.showNotice('');
      } catch (error) {
        this.showNotice(errorMessage(error));
      }
    });
  }

  #copyButton(id: string, copy: () => Promise<void>): void {
    const button = $<HTMLButtonElement>(id);
    const label = button.textContent;
    this.#button(id, async () => {
      await copy();
      button.textContent = t('copied');
      setTimeout(() => {
        button.textContent = label;
      }, 1500);
    });
  }

  #button(id: string, action: () => Promise<void>): void {
    const button = $<HTMLButtonElement>(id);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await action();
      } finally {
        button.disabled = false;
      }
    });
  }

  // Video and people

  #openShared(): void {
    const { controller } = this;
    const offered = controller.needsTab ? this.#offered : undefined;
    const url = offered?.url ?? controller.missingVideo?.url;
    if (!url) return;
    // Called directly from the click, as browsers require.
    void VideoTab.requestAccess(url).then(async (allowed) => {
      if (!allowed) return this.showNotice(t('accessDenied', url.hostname));
      if (!offered) return controller.openSharedVideo();
      this.#offered = undefined;
      await controller.tab.attach(offered.tabId);
      this.draw();
    });
  }

  #remove(id: string): void {
    const name = this.#people().find((person) => person.id === id)?.name ?? '';
    if (!confirm(t('removeConfirm', name))) return;
    this.controller.party.remove(id, this.controller.mode === 'relay');
  }

  // Call

  /** `false` when it failed, after showing why. */
  async #attempt(action: () => Promise<void>): Promise<boolean> {
    let done = true;
    try {
      await action();
      this.showNotice('');
    } catch (error) {
      done = false;
      this.showNotice(t(callText[error instanceof CallError ? error.problem : 'failed']));
    }
    await this.#listDevices();
    this.draw();
    return done;
  }

  /** The microphone and camera buttons over the video. */
  async #callFromChat(device: 'microphone' | 'camera'): Promise<void> {
    const { call } = this.controller;
    const { inCall } = call.status;
    if (inCall && device === 'microphone') return $('mic').click();
    // The browser asks for permission in this window, so it has to be in front to be seen.
    const granted = await navigator.permissions
      .query({ name: device as PermissionName })
      .then(({ state }) => state === 'granted')
      .catch(() => false);
    if (!granted) await this.#comeForward();
    let done = inCall || (await this.#attempt(() => call.join()));
    if (done && device === 'camera') {
      const chosen = $<HTMLSelectElement>('camera-device').value || undefined;
      done = await this.#attempt(() => call.setCamera(!call.status.camera, chosen));
    }
    // The reason is written in this window.
    if (!done) await this.#comeForward();
  }

  #connectCall(): void {
    const { call } = this.controller;
    const attempt = (action: () => Promise<void>) => async () => {
      await this.#attempt(action);
    };
    const microphone = $<HTMLSelectElement>('mic-device');
    const camera = $<HTMLSelectElement>('camera-device');
    const talk = $<HTMLInputElement>('push-to-talk');
    this.#button(
      'call-join',
      attempt(() => call.join()),
    );
    this.#button('call-leave', async () => call.leave());
    this.#button('mic', async () => call.setMuted(call.status.mic));
    this.#button(
      'camera',
      attempt(() => call.setCamera(!call.status.camera, camera.value || undefined)),
    );
    microphone.addEventListener(
      'change',
      attempt(() => call.switchMicrophone(microphone.value)),
    );
    camera.addEventListener(
      'change',
      attempt(() => call.switchCamera(camera.value)),
    );
    talk.addEventListener('change', () => call.setMuted(talk.checked));
    this.#button('float', () => this.#floating.toggle());

    const isTyping = (event: KeyboardEvent) =>
      event.target instanceof Element &&
      event.target.closest('input:not([type="checkbox"]), textarea, select') !== null;
    document.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' || !talk.checked || !call.status.inCall || isTyping(event)) return;
      event.preventDefault();
      if (event.repeat) return;
      this.#talking = true;
      call.setMuted(false);
    });
    const stopTalking = (event?: KeyboardEvent) => {
      if (!this.#talking || (event && event.code !== 'Space')) return;
      event?.preventDefault();
      this.#talking = false;
      call.setMuted(true);
    };
    document.addEventListener('keyup', stopTalking);
    window.addEventListener('blur', () => stopTalking());
  }

  async #listDevices(): Promise<void> {
    if (!this.controller.call.status.inCall) return;
    const { microphone, camera } = this.controller.call;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (id: string, kind: MediaDeviceKind, stream: MediaStream | undefined) => {
      const current = stream?.getTracks()[0]?.getSettings().deviceId;
      const select = $<HTMLSelectElement>(id);
      const chosen = current ?? select.value;
      select.replaceChildren(
        ...devices
          .filter((device) => device.kind === kind && device.deviceId)
          .map((device) =>
            h('option', {
              value: device.deviceId,
              textContent: device.label || kind,
              selected: device.deviceId === chosen,
            }),
          ),
      );
    };
    fill('mic-device', 'audioinput', microphone);
    fill('camera-device', 'videoinput', camera);
  }

  // Settings

  async #connectSettings(): Promise<void> {
    const { controller } = this;
    const settings = await loadSettings();
    const field = (id: string) => $<HTMLInputElement>(id);
    const relays = $<HTMLTextAreaElement>('relays');
    const dialog = $<HTMLDialogElement>('settings');
    const open = () => {
      $('settings-notice').textContent = '';
      dialog.showModal();
      void this.#listDevices();
    };
    $('settings-open').addEventListener('click', open);
    for (const id of ['failed-settings', 'relay-fix']) {
      $(id).addEventListener('click', () => {
        $<HTMLDetailsElement>('network-details').open = true;
        open();
      });
    }
    $('settings-close').addEventListener('click', () => dialog.close());
    field('lower-volume').checked = settings.lowerVolume;
    relays.value = settings.relayUrls.join('\n');
    field('stun').value = settings.stunUrl;
    field('turn-url').value = settings.turn?.url ?? '';
    field('turn-user').value = settings.turn?.username ?? '';
    field('turn-password').value = settings.turn?.credential ?? '';
    field('share-turn').checked = settings.shareTurn;

    field('host-only').addEventListener('change', ({ target }) => {
      controller.party.setControl((target as HTMLInputElement).checked ? 'host' : 'everyone');
    });
    field('show-sidebar').addEventListener('change', ({ target }) => {
      controller.tab.showSidebar((target as HTMLInputElement).checked);
    });
    field('lower-volume').addEventListener('change', async ({ target }) => {
      const lowerVolume = (target as HTMLInputElement).checked;
      controller.updateSettings(await saveSettings({ lowerVolume }));
    });
    $('network').addEventListener('submit', async (event) => {
      event.preventDefault();
      const turnUrl = field('turn-url').value.trim();
      try {
        await saveSettings({
          relayUrls: relays.value.split(/\s+/).filter(Boolean),
          stunUrl: field('stun').value.trim(),
          shareTurn: field('share-turn').checked,
          turn: turnUrl
            ? {
                url: turnUrl,
                username: field('turn-user').value,
                credential: field('turn-password').value,
              }
            : undefined,
        });
        $('settings-notice').textContent = t('saved');
      } catch {
        $('settings-notice').textContent = t('settingsError');
      }
    });
  }

  // Reactions

  #connectReactions(): void {
    const picker = reactionPicker((emoji) => this.controller.party.sendReaction(emoji));
    const toggle = $<HTMLButtonElement>('react');
    const show = (open: boolean) => {
      $('reaction-picker').hidden = !open;
      toggle.ariaExpanded = String(open);
    };
    $('reaction-picker').append(picker);
    toggle.addEventListener('click', () => show(Boolean($('reaction-picker').hidden)));
    $('conversation').addEventListener('keydown', ({ key }) => {
      if (key !== 'Escape' || $('reaction-picker').hidden) return;
      show(false);
      toggle.focus();
    });
  }

  // Frames we put over the video: the chat and the reactions

  #onPageFrame = (port: Browser.runtime.Port) => {
    const { tab, id } = port.sender ?? {};
    if (id !== browser.runtime.id || tab?.id !== this.controller.tab.tabId) return;
    if (port.name === REACTIONS_PORT) {
      this.#rain = port;
      port.onDisconnect.addListener(() => {
        if (this.#rain === port) this.#rain = undefined;
      });
    }
    if (port.name !== SIDEBAR_PORT) return;
    this.#sidebar = port;
    this.#lastView = '';
    port.onMessage.addListener((raw: unknown) => {
      const message = fromSidebarSchema.safeParse(raw).data;
      if (message?.type === 'chat') this.controller.party.sendChat(message.text);
      if (message?.type === 'continue') this.controller.party.continueAnyway();
      if (message?.type === 'reaction') this.controller.party.sendReaction(message.emoji);
      if (message?.type === 'signal') void this.#mirror.receive(message.signal);
      if (message?.type === 'floating') this.#floating.setLentFloating(message.on);
      if (message?.type === 'show') void this.#comeForward();
      if (message?.type === 'mic') void this.#callFromChat('microphone');
      if (message?.type === 'camera') void this.#callFromChat('camera');
      if (message?.type === 'leave') $('leave').click();
      if (message?.type !== 'mirror') return;
      if (message.on) void this.#mirror.start();
      else this.#mirror.stop();
    });
    port.onDisconnect.addListener(() => {
      if (this.#sidebar !== port) return;
      this.#sidebar = undefined;
      this.#mirror.stop();
    });
    this.draw();
  };

  /** Puts this window in front, with its Picture in Picture button ready to press. */
  async #comeForward(): Promise<void> {
    // Whoever asked for the window wants it to stay.
    this.#tucked = true;
    const { id } = await browser.windows.getCurrent();
    if (id !== undefined) await browser.windows.update(id, { state: 'normal', focused: true });
    $('float').focus();
  }

  /**
   * Minimizes this window once friends are here and the chat over the video has the controls.
   * Only once: if the person brings it back, it stays.
   */
  #tuckAway(): void {
    const idle = () =>
      !this.#tucked &&
      this.#sidebar !== undefined &&
      this.controller.party.members.length > 1 &&
      !this.controller.missingVideo &&
      !$<HTMLDialogElement>('settings').open;
    if (this.#tucking !== undefined || !idle()) return;
    this.#tucking = setTimeout(async () => {
      this.#tucking = undefined;
      if (!idle()) return;
      const { id, type } = await browser.windows.getCurrent();
      // Never a browser window: that one has the video in it.
      if (id === undefined || type !== 'popup') return;
      this.#tucked = true;
      await browser.windows.update(id, { state: 'minimized' });
    }, TUCK_MS);
  }

  #updateSidebar(view: PartyView): void {
    if (!this.#sidebar) return;
    const { people, status, call, chat } = view;
    const key = JSON.stringify([people, status, call, chat.at(-1)?.id, chat.length]);
    if (key === this.#lastView) return;
    this.#lastView = key;
    const message: ToSidebar = { type: 'view', view };
    this.#sidebar.postMessage(message);
  }
}
