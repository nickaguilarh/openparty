import { CallError, type TransportProblem } from '@openparty/p2p';
import { MAX_PEERS } from '@openparty/protocol';
import { type Browser, browser } from 'wxt/browser';
import { t } from '../i18n.ts';
import {
  fromSidebarSchema,
  type PartyView,
  type PersonView,
  presenceText,
  SIDEBAR_PORT,
  type ToSidebar,
} from '../messages.ts';
import { loadSettings, saveSettings } from '../settings.ts';
import { $, h } from '../ui/dom.ts';
import { ChatList, connectChatForm, seatColors } from '../ui/people.ts';
import { Row, type Seat } from '../ui/row.ts';
import type { Controller } from './controller.ts';
import { Floating } from './floating.ts';
import { errorMessage } from './setup.ts';
import { SpeechDetector } from './speech.ts';
import { VideoTab } from './video-tab.ts';
import { Voices } from './voices.ts';

const callText = {
  permission: 'callPermission',
  'no-device': 'callNoDevice',
  'too-many-cameras': 'callTooMany',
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

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  if (hours > 0) parts.unshift(hours);
  return parts.map((part, index) => (index ? String(part).padStart(2, '0') : part)).join(':');
};

/** The screen shown during a party. */
export class Room {
  readonly #row: Row;
  readonly #voices = new Voices($('audio'));
  readonly #floating: Floating;
  readonly #chat = new ChatList($('chat'));
  readonly #speech: SpeechDetector;
  #speaking = new Set<string>();
  #sidebar: Browser.runtime.Port | undefined;
  #lastView = '';
  #drawing = false;
  #talking = false;
  #problem: TransportProblem | undefined;
  /** The person whose options are open. */
  #selected: string | undefined;
  /** The host opened the codes panel for one more friend. */
  #inviting = false;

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
      },
      () => this.draw(),
    );
    this.#speech = new SpeechDetector((speaking) => {
      this.#speaking = speaking;
      const others = [...speaking].some((id) => id !== controller.party.selfId);
      controller.setSpeaking(others);
      this.draw();
    });
    this.#connectInvites();
    this.#connectPerson();
    this.#connectCall();
    void this.#connectSettings();
    connectChatForm($<HTMLFormElement>('chat-form'), (text) => {
      controller.party.sendChat(text);
      this.draw();
    });
    $('chat').ariaLabel = t('chat');
    $('continue').addEventListener('click', () => controller.party.continueAnyway());
    $('leave').addEventListener('click', actions.onLeave);
    $('retry').addEventListener('click', actions.onRetry);
    $('missing-open').addEventListener('click', () => this.#openShared());
    browser.runtime.onConnect.addListener(this.#onSidebar);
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
    this.draw();
  }

  close(): void {
    browser.runtime.onConnect.removeListener(this.#onSidebar);
    this.#sidebar?.disconnect();
    this.#floating.close();
    this.#speech.close();
    this.#row.update([]);
    this.#voices.update(new Map(), new Set());
    $<HTMLDialogElement>('settings').close();
  }

  #people(): PersonView[] {
    const { party } = this.controller;
    const names = party.members.map((member) => member.profile?.nickname.toLowerCase());
    const colors = seatColors(party.members.map((member) => member.profile?.color));
    return party.members.map((member, index) => {
      const name = member.profile?.nickname;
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
      };
    });
  }

  /** True when there is no party to show, only the reason why. */
  get #failed(): boolean {
    const { party } = this.controller;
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
    if (people.length === 1) {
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
    if (party.ready && people.length > 1) this.#problem = undefined;
    const screen = this.#screen(people);
    const failed = this.#failed;
    // Changing only what is different keeps screen readers from repeating it.
    if ($('status').textContent !== screen.text) $('status').textContent = screen.text;
    $('status-detail').textContent = screen.detail ?? '';
    for (const id of ['continue', 'missing-open', 'invite-copy']) {
      $(id).hidden = screen.action !== id;
    }
    if (missingVideo) $('missing-open').textContent = t('openVideo', missingVideo.url.hostname);
    // Read by the automated tests and useful when reporting a problem.
    document.body.dataset.drift = String(driftMs);
    document.body.dataset.ready = String(party.ready);
    document.body.dataset.host = String(party.isHost);

    const seats: Seat[] = people.map((person) => {
      const member = party.members.find(({ id }) => id === person.id);
      return {
        person,
        state: t(presenceText[person.presence]),
        camera: person.self
          ? call.camera
          : member?.call.camera
            ? call.remote.get(person.id)?.camera
            : undefined,
        speaking: this.#speaking.has(person.id),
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
    const alone = people.length === 1;
    const showCodes = mode === 'manual' && party.isHost && (alone || this.#inviting);
    $('invite-manual').hidden = !showCodes;
    $('reply').hidden = !this.reply || party.ready || failed;
    $('conversation').hidden = failed || !party.ready || showCodes;
    $('failed').hidden = !failed;
    $('control-row').hidden = !party.isHost;
    $<HTMLInputElement>('host-only').checked = party.control === 'host';
    this.#drawCall();
    const status = { text: screen.text, canContinue: screen.action === 'continue' };
    this.#floating.update({
      seats,
      notice: party.target?.waitingFor.length ? screen.text : undefined,
      message: party.chat.at(-1),
      call: call.status,
    });
    this.#updateSidebar({ people, chat: party.chat, status });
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
    if (id) $('person-close').focus();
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
    $('person-mute').addEventListener('click', () => {
      const audio = player();
      if (audio) audio.muted = !audio.muted;
      this.draw();
    });
    $('person-remove').addEventListener('click', () => {
      if (this.#selected) this.#remove(this.#selected);
    });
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
    const missing = this.controller.missingVideo;
    if (!missing) return;
    // Called directly from the click, as browsers require.
    void VideoTab.requestAccess(missing.url).then((allowed) => {
      if (allowed) return this.controller.openSharedVideo();
      this.showNotice(t('accessDenied', missing.url.hostname));
    });
  }

  #remove(id: string): void {
    const name = this.#people().find((person) => person.id === id)?.name ?? '';
    if (!confirm(t('removeConfirm', name))) return;
    this.controller.party.remove(id, this.controller.mode === 'relay');
  }

  // Call

  #connectCall(): void {
    const { call } = this.controller;
    const attempt = (action: () => Promise<void>) => async () => {
      try {
        await action();
        this.showNotice('');
      } catch (error) {
        this.showNotice(t(callText[error instanceof CallError ? error.problem : 'failed']));
      }
      await this.#listDevices();
      this.draw();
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
    $('failed-settings').addEventListener('click', () => {
      $<HTMLDetailsElement>('network-details').open = true;
      open();
    });
    $('settings-close').addEventListener('click', () => dialog.close());
    field('lower-volume').checked = settings.lowerVolume;
    relays.value = settings.relayUrls.join('\n');
    field('stun').value = settings.stunUrl;
    field('turn-url').value = settings.turn?.url ?? '';
    field('turn-user').value = settings.turn?.username ?? '';
    field('turn-password').value = settings.turn?.credential ?? '';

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

  // On-page chat

  #onSidebar = (port: Browser.runtime.Port) => {
    const { tab, id } = port.sender ?? {};
    if (port.name !== SIDEBAR_PORT || id !== browser.runtime.id) return;
    if (tab?.id !== this.controller.tab.tabId) return;
    this.#sidebar = port;
    this.#lastView = '';
    port.onMessage.addListener((raw: unknown) => {
      const message = fromSidebarSchema.safeParse(raw).data;
      if (message?.type === 'chat') this.controller.party.sendChat(message.text);
      if (message?.type === 'continue') this.controller.party.continueAnyway();
    });
    port.onDisconnect.addListener(() => {
      if (this.#sidebar === port) this.#sidebar = undefined;
    });
    this.draw();
  };

  #updateSidebar(view: PartyView): void {
    if (!this.#sidebar) return;
    const key = JSON.stringify([view.people, view.status, view.chat.at(-1)?.id, view.chat.length]);
    if (key === this.#lastView) return;
    this.#lastView = key;
    const message: ToSidebar = { type: 'view', view };
    this.#sidebar.postMessage(message);
  }
}
