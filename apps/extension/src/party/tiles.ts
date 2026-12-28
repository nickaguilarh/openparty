import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { h } from '../ui/dom.ts';
import { avatarElement } from '../ui/people.ts';

export interface TileState {
  person: PersonView;
  detail: string;
  camera: MediaStream | undefined;
  voice: MediaStream | undefined;
  speaking: boolean;
  removable: boolean;
}

/** One person: name, camera and personal volume. Reused, so video never restarts. */
class Tile {
  readonly element: HTMLLIElement;
  readonly #video = h('video', { autoplay: true, playsInline: true, muted: true });
  readonly #audio = h('audio', { autoplay: true });
  readonly #who = h('div', { className: 'who' });
  readonly #name = h('span', { className: 'name' });
  readonly #detail = h('span', { className: 'hint' });
  readonly #volume: HTMLInputElement;
  readonly #mute: HTMLButtonElement;
  readonly #remove: HTMLButtonElement;
  readonly #sound: HTMLElement;
  #avatarKey = '';

  constructor(self: boolean, audioHome: HTMLElement, onRemove: () => void) {
    this.#volume = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '1' });
    this.#mute = h('button', { type: 'button', ariaPressed: 'false' }, t('mute'));
    this.#remove = h('button', { type: 'button', className: 'danger' }, t('remove'));
    this.#sound = h('div', { className: 'controls' }, this.#volume, this.#mute);
    this.#volume.addEventListener('input', () => {
      this.#audio.volume = Number(this.#volume.value);
    });
    this.#mute.addEventListener('click', () => {
      this.#audio.muted = !this.#audio.muted;
      this.#mute.ariaPressed = String(this.#audio.muted);
      this.#mute.textContent = t(this.#audio.muted ? 'unmute' : 'mute');
    });
    this.#remove.addEventListener('click', onRemove);
    this.#video.classList.toggle('mirror', self);
    this.element = h(
      'li',
      {},
      this.#video,
      this.#who,
      this.#sound,
      h('div', { className: 'controls' }, this.#remove),
    );
    if (!self) audioHome.append(this.#audio);
  }

  update({ person, detail, camera, voice, speaking, removable }: TileState): void {
    const avatarKey = `${person.color}${person.avatar ?? person.name}`;
    if (avatarKey !== this.#avatarKey) {
      this.#avatarKey = avatarKey;
      this.#who.replaceChildren(avatarElement(person), h('div', {}, this.#name, this.#detail));
    }
    this.#name.textContent = person.name;
    this.#name.title = person.name;
    this.#detail.textContent = detail;
    this.element.classList.toggle('speaking', speaking);
    this.element.dataset.presence = person.presence;
    this.#video.hidden = !camera;
    if (this.#video.srcObject !== (camera ?? null)) this.#video.srcObject = camera ?? null;
    const heard = person.self ? null : (voice ?? null);
    if (this.#audio.srcObject !== heard) this.#audio.srcObject = heard;
    this.#sound.hidden = !heard;
    this.#remove.hidden = !removable;
    this.#volume.ariaLabel = t('volumeOf', person.name);
    this.#mute.ariaLabel = t('muteName', person.name);
    this.#remove.ariaLabel = t('removeName', person.name);
  }

  destroy(): void {
    this.#video.srcObject = null;
    this.#audio.srcObject = null;
    this.#audio.remove();
    this.element.remove();
  }
}

export class Tiles {
  #tiles = new Map<string, Tile>();

  constructor(
    private readonly list: HTMLElement,
    private readonly audioHome: HTMLElement,
    private readonly onRemove: (id: string) => void,
  ) {}

  update(states: TileState[]): void {
    const ids = new Set(states.map(({ person }) => person.id));
    for (const [id, tile] of this.#tiles) {
      if (ids.has(id)) continue;
      tile.destroy();
      this.#tiles.delete(id);
    }
    for (const state of states) {
      const { id, self } = state.person;
      let tile = this.#tiles.get(id);
      if (!tile) {
        tile = new Tile(self, this.audioHome, () => this.onRemove(id));
        this.#tiles.set(id, tile);
        this.list.append(tile.element);
      }
      tile.update(state);
    }
  }
}
