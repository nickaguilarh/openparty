import { t } from '../i18n.ts';
import { type DeviceKind, SIDEBAR_COVER } from '../messages.ts';
import { $, h } from './dom.ts';
import type { PartyClient } from './party-client.ts';
import { ProfileForm } from './profile-form.ts';

const field = (id: string) => $<HTMLInputElement>(id);
const area = (id: string) => $<HTMLTextAreaElement>(id);

/** The settings, in the center of the page. The frame of the chat covers it while they are open. */
export class SettingsDialog {
  readonly #dialog = $<HTMLDialogElement>('settings');
  #saving = false;
  #readsLog = false;

  constructor(private readonly client: PartyClient) {
    const form = new ProfileForm((profile) => client.send({ type: 'profile', profile }));
    client.on('settings', ({ settings, profile, invalid }) => {
      if (profile) form.show(profile);
      field('lower-volume').checked = settings.lowerVolume;
      if (this.#saving) $('settings-notice').textContent = t(invalid ? 'settingsError' : 'saved');
      this.#saving = false;
      // What was typed stays, so it can be corrected.
      if (invalid) return;
      area('relays').value = settings.relayUrls.join('\n');
      field('stun').value = settings.stunUrl;
      field('turn-url').value = settings.turn?.url ?? '';
      field('turn-user').value = settings.turn?.username ?? '';
      field('turn-password').value = settings.turn?.credential ?? '';
      field('share-turn').checked = settings.shareTurn;
    });
    client.on('devices', ({ devices, microphone, camera }) => {
      const fill = (id: string, list: typeof devices.cameras, chosen: string | undefined) =>
        $(id).replaceChildren(
          ...list.map(({ id: value, label }) =>
            h('option', { value, textContent: label, selected: value === chosen }),
          ),
        );
      fill('mic-device', devices.microphones, microphone);
      fill('camera-device', devices.cameras, camera);
    });
    client.on('log', ({ text }) => {
      if ($('connection-log').textContent !== text) $('connection-log').textContent = text;
    });

    $('settings-open').addEventListener('click', () => this.open());
    $('settings-close').addEventListener('click', () => this.close());
    this.#dialog.addEventListener('close', () => {
      window.parent.postMessage({ [SIDEBAR_COVER]: false }, '*');
      this.draw();
    });
    $('connection').addEventListener('toggle', () => this.draw());
    $('connection-copy').addEventListener('click', async () => {
      await navigator.clipboard.writeText($('connection-log').textContent ?? '');
      $('connection-copied').textContent = t('copied');
    });
    this.#connectFields();
  }

  get isOpen(): boolean {
    return this.#dialog.open;
  }

  open(section?: 'network'): void {
    if (section === 'network') $<HTMLDetailsElement>('network-details').open = true;
    $('settings-notice').textContent = '';
    window.parent.postMessage({ [SIDEBAR_COVER]: true }, '*');
    this.#dialog.showModal();
    this.client.send({ type: 'devices' });
    this.draw();
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }

  draw(): void {
    const { view } = this.client;
    if (!view) return;
    $('control-row').hidden = !view.isHost;
    field('host-only').checked = view.control === 'host';
    field('push-to-talk').checked = view.call.pushToTalk;
    $('devices').hidden = !view.call.inCall;
    // The chat shows the same text while there is trouble.
    const wanted = view.troubled || (this.#dialog.open && $<HTMLDetailsElement>('connection').open);
    if (wanted === this.#readsLog) return;
    this.#readsLog = wanted;
    this.client.send({ type: 'log', on: wanted });
  }

  #connectFields(): void {
    const { client } = this;
    const onToggle = (id: string, send: (on: boolean) => void) =>
      field(id).addEventListener('change', () => send(field(id).checked));
    onToggle('host-only', (on) => client.send({ type: 'control', mode: on ? 'host' : 'everyone' }));
    onToggle('push-to-talk', (on) => client.send({ type: 'pushToTalk', on }));
    onToggle('lower-volume', (lowerVolume) =>
      client.send({ type: 'settings', change: { lowerVolume } }),
    );
    const choose = (id: string, kind: DeviceKind) => {
      const list = $<HTMLSelectElement>(id);
      list.addEventListener('change', () => {
        client.send({ type: 'chooseDevice', kind, id: list.value });
      });
    };
    choose('mic-device', 'microphone');
    choose('camera-device', 'camera');

    $('network').addEventListener('submit', (event) => {
      event.preventDefault();
      const url = field('turn-url').value.trim();
      this.#saving = true;
      client.send({
        type: 'settings',
        change: {
          relayUrls: area('relays').value.split(/\s+/).filter(Boolean),
          stunUrl: field('stun').value.trim(),
          shareTurn: field('share-turn').checked,
          turn: url
            ? {
                url,
                username: field('turn-user').value,
                credential: field('turn-password').value,
              }
            : null,
        },
      });
    });
  }
}
