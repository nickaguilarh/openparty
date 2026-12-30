import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { h } from './dom.ts';
import { bars, levelText, noCameraIcon } from './link.ts';
import { faceElement } from './people.ts';

export interface Seat {
  person: Pick<
    PersonView,
    'id' | 'name' | 'color' | 'avatar' | 'self' | 'host' | 'presence' | 'link' | 'relayed'
  >;
  /** Written under the name, because a picture alone must never carry the state. */
  state: string;
  camera?: MediaStream | undefined;
  speaking?: boolean;
  /** Drawn low, like whoever is not ready, while the party cannot reach them. */
  waiting?: boolean;
  /** Shown on the person for a moment. A new key shows it again. */
  reaction?: { emoji: string; key: string } | undefined;
}

interface RowActions {
  onSelect: (id: string) => void;
  onInvite: () => void;
}

/** How a camera is drawn. `last` is the odd one out, alone in its line. */
export type Tile = 'wide' | 'half' | 'last';

/** Cameras go two by two. Takes how many people have one on. */
export const cameraTiles = (cameras: number): Tile[] =>
  Array.from({ length: cameras }, (_, index) => {
    if (cameras === 1) return 'wide';
    return index === cameras - 1 && cameras % 2 === 1 ? 'last' : 'half';
  });

/** One person in front of the screen. Reused between updates, so video never restarts. */
class Figure {
  readonly element: HTMLLIElement;
  readonly #figure: HTMLElement;
  readonly #video = h('video', { autoplay: true, playsInline: true, muted: true });
  readonly #name = h('span', { className: 'name' });
  readonly #state = h('span', { className: 'state' });
  #face: HTMLElement | undefined;
  #faceKey = '';
  #sticker: HTMLElement | undefined;
  #stickerKey: string | undefined;
  #link: HTMLElement | undefined;
  #linkKey = '';

  constructor(self: boolean, onSelect: (() => void) | undefined) {
    this.#figure = onSelect
      ? h('button', { type: 'button', className: 'figure' }, this.#video)
      : h('span', { className: 'figure' }, this.#video);
    if (onSelect) this.#figure.addEventListener('click', onSelect);
    this.#video.classList.toggle('mirror', self);
    this.element = h('li', { className: 'person' }, this.#figure, this.#name, this.#state);
  }

  update(
    { person, state, camera, speaking = false, waiting = false, reaction }: Seat,
    tile: Tile | undefined,
  ): void {
    const { classList, style, dataset } = this.element;
    style.setProperty('--c', person.color);
    dataset.presence = person.presence;
    classList.toggle('loading', waiting || person.presence !== 'ready');
    classList.toggle('cam', camera !== undefined);
    classList.toggle('self', person.self);
    if (tile) dataset.tile = tile;
    else delete dataset.tile;
    classList.toggle('speaking', speaking);

    if (reaction?.key !== this.#stickerKey) {
      this.#stickerKey = reaction?.key;
      this.#sticker?.remove();
      this.#sticker =
        reaction &&
        h('span', { className: 'sticker', attrs: { 'aria-hidden': 'true' } }, reaction.emoji);
      if (this.#sticker) this.element.append(this.#sticker);
    }

    this.#updateLink(person);

    const faceKey = person.avatar ?? person.name;
    if (faceKey !== this.#faceKey) {
      this.#faceKey = faceKey;
      this.#face?.remove();
      this.#face = faceElement(person);
      this.#figure.append(this.#face);
    }
    if (this.#face) this.#face.hidden = camera !== undefined;
    this.#video.hidden = !camera;
    if (this.#video.srcObject !== (camera ?? null)) this.#video.srcObject = camera ?? null;

    this.#name.textContent = person.name;
    this.#name.title = person.name;
    this.#state.textContent = state;
    this.#state.title = state;
    if (this.#figure.localName === 'button') {
      const signal = person.link && !person.relayed && t(levelText[person.link.level]);
      const notes = [
        person.name,
        person.host && t('host'),
        state,
        signal && `${t('signal')}: ${signal}`,
      ];
      this.#figure.ariaLabel = notes.filter(Boolean).join(', ');
    }
  }

  /** Signal bars, or why there is no camera. The button says it in words, and opens more. */
  #updateLink({ link, relayed = false }: Seat['person']): void {
    const key = relayed ? 'relayed' : (link?.level ?? '');
    if (key === this.#linkKey) return;
    this.#linkKey = key;
    this.#link?.remove();
    this.#link = undefined;
    if (!key) return;
    this.#link = h('span', { className: 'link', attrs: { 'aria-hidden': 'true' } });
    this.#link.classList.toggle('relayed', relayed);
    this.#link.append(relayed || !link ? noCameraIcon() : bars(link.level));
    this.element.append(this.#link);
  }

  destroy(): void {
    this.#video.srcObject = null;
    this.element.remove();
  }
}

/** The people in front of the screen, and the free seats beside them. */
export class Row {
  #figures = new Map<string, Figure>();
  #free: HTMLLIElement[] = [];

  /** Without actions the row only shows people, and nothing in it can be pressed. */
  constructor(
    private readonly list: HTMLElement,
    private readonly actions?: RowActions,
  ) {}

  update(seats: Seat[], freeSeats = 0, inviteLabel = ''): void {
    const ids = new Set(seats.map(({ person }) => person.id));
    for (const [id, figure] of this.#figures) {
      if (ids.has(id)) continue;
      figure.destroy();
      this.#figures.delete(id);
    }
    const filmed = seats.filter(({ camera }) => camera).map(({ person }) => person.id);
    const tiles = cameraTiles(filmed.length);
    const cameras = new Map(filmed.map((id, index) => [id, tiles[index]]));
    const bench = seats.find(({ camera }) => !camera)?.person.id;
    for (const seat of seats) {
      const { id, self } = seat.person;
      let figure = this.#figures.get(id);
      if (!figure) {
        const { actions } = this;
        figure = new Figure(self, actions && (() => actions.onSelect(id)));
        this.#figures.set(id, figure);
        // In the document before its camera starts, or the video would not play.
        this.list.insertBefore(figure.element, this.#free[0] ?? null);
      }
      figure.update(seat, cameras.get(id));
      figure.element.classList.toggle('first', id === bench);
    }
    while (this.#free.length > freeSeats) this.#free.pop()?.remove();
    while (this.#free.length < freeSeats) {
      const seat = this.#freeSeat(this.#free.length === 0);
      this.#free.push(seat);
      this.list.append(seat);
    }
    const first = this.#free[0]?.querySelector('button');
    if (first) first.ariaLabel = inviteLabel;
    this.list.classList.toggle('stage', cameras.size > 0);
  }

  /** Every free seat invites, but the keyboard and screen readers need only the first. */
  #freeSeat(first: boolean): HTMLLIElement {
    const { actions } = this;
    const figure = actions
      ? h('button', { type: 'button', className: 'figure', tabIndex: first ? 0 : -1 }, '+')
      : h('span', { className: 'figure' });
    if (actions) figure.addEventListener('click', actions.onInvite);
    const name = h('span', { className: 'name' }, actions && t('invite'));
    const seat = h(
      'li',
      { className: 'person empty' },
      figure,
      name,
      h('span', { className: 'state' }),
    );
    if (!first) seat.ariaHidden = 'true';
    return seat;
  }
}
