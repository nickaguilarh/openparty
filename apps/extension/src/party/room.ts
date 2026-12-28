import { CallError } from '@openparty/p2p';
import { MAX_PEERS, type Presence } from '@openparty/protocol';
import { type Browser, browser } from 'wxt/browser';
import { type MessageKey, t } from '../i18n.ts';
import {
  fromSidebarSchema,
  type PartyView,
  type PersonView,
  SIDEBAR_PORT,
  type ToSidebar,
} from '../messages.ts';
import { loadSettings, saveSettings } from '../settings.ts';
import { $, h } from '../ui/dom.ts';
import { ChatList, connectChatForm } from '../ui/people.ts';
import type { Controller } from './controller.ts';
import { errorMessage } from './setup.ts';
import { SpeechDetector } from './speech.ts';
import { Tiles } from './tiles.ts';
import { VideoTab } from './video-tab.ts';

const presenceText: Record<Presence, MessageKey> = {
  ready: 'presenceReady',
  buffering: 'presenceBuffering',
  ad: 'presenceAd',
  'no-video': 'presenceNoVideo',
};
const callText = {
  permission: 'callPermission',
  'no-device': 'callNoDevice',
  'too-many-cameras': 'callTooMany',
  failed: 'callFailed',
} as const;

interface PictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

/** The screen shown during a party. */
export class Room {
  readonly #tiles: Tiles;
  readonly #chat = new ChatList($('chat'));
  readonly #speech: SpeechDetector;
  #speaking = new Set<string>();
  #sidebar: Browser.runtime.Port | undefined;
  #lastView = '';
  #drawing = false;
  #talking = false;
  #floating: Window | undefined;

  constructor(
    private readonly controller: Controller,
    reply: string | undefined,
    private readonly showNotice: (text: string) => void,
    onLeave: () => void,
  ) {
    $('setup').hidden = true;
    $('room').hidden = false;
    this.#tiles = new Tiles($('people'), $('audio'), (id) => this.#remove(id));
    this.#speech = new SpeechDetector((speaking) => {
      this.#speaking = speaking;
      const others = [...speaking].some((id) => id !== controller.party.selfId);
      controller.setSpeaking(others);
      this.draw();
    });
    this.#connectInvites(reply);
    this.#connectCall();
    void this.#connectSettings();
    connectChatForm($<HTMLFormElement>('chat-form'), (text) => {
      controller.party.sendChat(text);
      this.draw();
    });
    const input = $<HTMLFormElement>('chat-form').elements.namedItem('text') as HTMLInputElement;
    input.placeholder = t('chatPlaceholder');
    input.ariaLabel = t('chatPlaceholder');
    $('chat').ariaLabel = t('chat');
    $('continue').addEventListener('click', () => controller.party.continueAnyway());
    $('leave').addEventListener('click', onLeave);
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

  close(): void {
    browser.runtime.onConnect.removeListener(this.#onSidebar);
    this.#sidebar?.disconnect();
    this.#floating?.close();
    this.#speech.close();
    this.#tiles.update([]);
  }

  #people(): PersonView[] {
    const { party } = this.controller;
    const names = party.members.map((member) => member.profile?.nickname.toLowerCase());
    return party.members.map((member) => {
      const name = member.profile?.nickname;
      return {
        id: member.id,
        name: name ?? t('connecting'),
        color: member.profile?.color ?? '#888888',
        ...(member.profile?.avatar ? { avatar: member.profile.avatar } : {}),
        self: member.id === party.selfId,
        host: member.id === party.hostId,
        duplicateName:
          name !== undefined && names.filter((other) => other === name.toLowerCase()).length > 1,
        presence: member.presence,
      };
    });
  }

  #status(people: PersonView[]): PartyView['status'] {
    const { party, blocked, page } = this.controller;
    const waiting = people.filter((person) => party.target?.waitingFor.includes(person.id));
    const simple = (key: MessageKey) => ({ text: t(key), canContinue: false });
    if (!party.ready) return simple('statusConnecting');
    if (blocked) return simple('statusBlocked');
    if (waiting.length > 0) {
      return {
        text: t('statusWaiting', waiting.map((person) => person.name).join(', ')),
        canContinue: party.canControl,
      };
    }
    if (page && people.find((person) => person.self)?.presence === 'no-video') {
      return simple('statusNoVideo');
    }
    if (people.length === 1) return simple('statusAlone');
    return simple(party.target?.playback.paused === false ? 'statusPlaying' : 'statusPaused');
  }

  #draw(): void {
    const { party, call, missingVideo, mode, driftMs } = this.controller;
    const people = this.#people();
    const status = this.#status(people);
    $('status').textContent = status.text;
    $('continue').hidden = !status.canContinue;
    $('people-title').textContent = t('people', people.length, MAX_PEERS);
    // Read by the automated tests and useful when reporting a problem.
    document.body.dataset.drift = String(driftMs);
    document.body.dataset.ready = String(party.ready);
    document.body.dataset.host = String(party.isHost);

    this.#tiles.update(
      people.map((person) => {
        const member = party.members.find(({ id }) => id === person.id);
        const remote = call.remote.get(person.id);
        const notes = [
          person.self && t('you'),
          person.host && t('host'),
          person.duplicateName && t('sameName'),
          t(presenceText[person.presence]),
        ];
        return {
          person,
          detail: notes.filter(Boolean).join(' · '),
          camera: person.self ? call.camera : member?.call.camera ? remote?.camera : undefined,
          voice: remote?.voice,
          speaking: this.#speaking.has(person.id),
          removable: party.isHost && !person.self,
        };
      }),
    );
    const voices = new Map<string, MediaStream>();
    if (call.microphone && call.status.mic) voices.set(party.selfId, call.microphone);
    for (const [id, { voice }] of call.remote) if (voice) voices.set(id, voice);
    this.#speech.update(voices);

    this.#chat.update(party.chat, people);
    $('missing').hidden = !missingVideo;
    if (missingVideo) {
      $('missing-title').textContent = t(
        'partyWatches',
        missingVideo.title || missingVideo.url.hostname,
      );
      $('missing-open').textContent = t('openVideo', missingVideo.url.hostname);
    }
    $('invite').hidden = mode === 'manual' && !party.isHost;
    $('invite-relay').hidden = mode !== 'relay';
    $('invite-manual').hidden = mode !== 'manual';
    if (party.ready) $('reply').hidden = true;
    $('control-row').hidden = !party.isHost;
    $<HTMLInputElement>('host-only').checked = party.control === 'host';
    this.#drawCall();
    this.#updateSidebar({ people, chat: party.chat, status });
  }

  #drawCall(): void {
    const { inCall, mic, camera } = this.controller.call.status;
    $('call-join').hidden = inCall;
    for (const id of ['mic', 'camera', 'call-leave', 'devices']) $(id).hidden = !inCall;
    $('float').hidden = !inCall || !('documentPictureInPicture' in window);
    $('mic').ariaPressed = String(mic);
    $('camera').ariaPressed = String(camera);
  }

  // Invites

  #connectInvites(reply: string | undefined): void {
    const { controller } = this;
    $('reply').hidden = !reply;
    $<HTMLTextAreaElement>('reply-code').value = reply ?? '';
    this.#copyButton('reply-copy', async () => reply ?? '');
    this.#copyButton('invite-copy', async () => {
      const { joinPage } = await loadSettings();
      const code = controller.invite ?? '';
      return joinPage ? `${joinPage}#${code}` : code;
    });
    const offer = $<HTMLTextAreaElement>('manual-offer');
    const answer = $<HTMLTextAreaElement>('manual-answer');
    this.#copyButton('manual-copy', async () => offer.value);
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
        this.showNotice('');
      } catch (error) {
        this.showNotice(errorMessage(error));
      }
    });
  }

  #copyButton(id: string, getText: () => Promise<string>): void {
    const button = $<HTMLButtonElement>(id);
    const label = button.textContent;
    this.#button(id, async () => {
      await navigator.clipboard.writeText(await getText());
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
    this.#button('float', () => this.#float());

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

  /** Chrome can keep a small window above everything, including full-screen video. */
  async #float(): Promise<void> {
    if (this.#floating) {
      this.#floating.close();
      return;
    }
    const api = (window as { documentPictureInPicture?: PictureInPicture })
      .documentPictureInPicture;
    if (!api) return;
    const floating = await api.requestWindow({ width: 320, height: 260 });
    this.#floating = floating;
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      floating.document.head.append(link.cloneNode(true));
    }
    floating.document.body.append($('people'));
    floating.addEventListener('pagehide', () => {
      const people = floating.document.getElementById('people');
      if (people) document.getElementById('tiles-home')?.append(people);
      this.#floating = undefined;
      this.draw();
    });
  }

  // Settings

  async #connectSettings(): Promise<void> {
    const { controller } = this;
    const settings = await loadSettings();
    const field = (id: string) => $<HTMLInputElement>(id);
    const relays = $<HTMLTextAreaElement>('relays');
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
        this.showNotice(t('saved'));
      } catch {
        this.showNotice(t('settingsError'));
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
