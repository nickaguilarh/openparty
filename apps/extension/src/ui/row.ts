import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { h } from './dom.ts';
import { bars, levelText, linkDetail, noCameraIcon, relayDetail } from './link.ts';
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
  /** Shown on the person for a moment. A new key shows it again. */
  reaction?: { emoji: string; key: string } | undefined;
}

interface RowActions {
  onSelect: (id: string) => void;
  onInvite: () => void;
}

// Everyone has their own height, given by their place in the row.
const HEIGHTS = [112, 128, 118, 132];

/** How a camera is drawn once somebody turns one on. `inset` is our own face over a friend's. */
export type Tile = 'wide' | 'half' | 'inset';

/** Cameras are drawn as large as their number allows. Takes only the people with one on. */
export function cameraTiles(cameras: readonly { id: string; self: boolean }[]): Map<string, Tile> {
  const others = cameras.filter(({ self }) => !self);
  const own = cameras.filter(({ self }) => self);
  // With a single friend, they get the whole space and we only need to check our own picture.
  const inset = others.length === 1 && own.length === 1;
  return new Map(
    [...others, ...own].map(({ id, self }, index) => {
      if (inset && self) return [id, 'inset'];
      if (cameras.length < 3 || (cameras.length === 3 && index === 0)) return [id, 'wide'];
      return [id, 'half'];
    }),
  );
}

const count = (tiles: Map<string, Tile>, tile: Tile) =>
  [...tiles.values()].filter((each) => each === tile).length;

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
  #detail: HTMLElement | undefined;
  #linkKey = '';
  readonly #pressable: boolean;

  constructor(self: boolean, onSelect: (() => void) | undefined) {
    this.#pressable = onSelect !== undefined;
    this.#figure = onSelect
      ? h('button', { type: 'button', className: 'figure' }, this.#video)
      : h('span', { className: 'figure' }, this.#video);
    if (onSelect) this.#figure.addEventListener('click', onSelect);
    this.#video.classList.toggle('mirror', self);
    this.element = h('li', { className: 'person' }, this.#figure, this.#name, this.#state);
  }

  update(
    { person, state, camera, speaking = false, reaction }: Seat,
    index: number,
    tile: Tile | undefined,
  ): void {
    const { classList, style, dataset } = this.element;
    style.setProperty('--c', person.color);
    style.setProperty('--tall', `${HEIGHTS[index % HEIGHTS.length]}px`);
    dataset.presence = person.presence;
    classList.toggle('loading', person.presence !== 'ready');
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
      const notes = [person.name, person.host && t('host'), state];
      this.#figure.ariaLabel = notes.filter(Boolean).join(', ');
    }
  }

  /** Signal bars in the corner, or why there is no camera; pressing shows more. */
  #updateLink({ name, link, relayed = false }: Seat['person']): void {
    const key = link || relayed ? JSON.stringify([name, link, relayed]) : '';
    if (key === this.#linkKey) return;
    this.#linkKey = key;
    if (!key) {
      this.#link?.remove();
      this.#detail?.remove();
      this.#link = this.#detail = undefined;
      return;
    }
    if (!this.#link) {
      // Where nothing can be pressed, the bars only show.
      this.#link = this.#pressable
        ? h('button', { type: 'button', className: 'link' })
        : h('span', { className: 'link', attrs: { role: 'img' } });
      this.element.append(this.#link);
      if (this.#pressable) this.#addDetail(this.#link);
    }
    this.#link.classList.toggle('relayed', relayed);
    this.#detail?.classList.toggle('relayed', relayed);
    if (relayed) {
      this.#link.ariaLabel = t('relayedFrom', name);
      this.#link.replaceChildren(noCameraIcon());
      this.#detail?.replaceChildren(...relayDetail());
    } else if (link) {
      this.#link.ariaLabel = t('signalOf', name, t(levelText[link.level]));
      this.#link.replaceChildren(bars(link.level));
      this.#detail?.replaceChildren(...linkDetail(link));
    }
  }

  #addDetail(button: HTMLElement): void {
    const detail = h('div', { className: 'link-detail', hidden: true });
    const show = (open: boolean) => {
      detail.hidden = !open;
      button.ariaExpanded = String(open);
      if (open) this.#keepInside(detail);
    };
    show(false);
    button.addEventListener('click', () => show(detail.hidden === true));
    detail.addEventListener('click', () => show(false));
    button.addEventListener('blur', () => show(false));
    this.#detail = detail;
    this.element.append(detail);
  }

  /** Moves the details of someone at the edge of the row back into view. */
  #keepInside(detail: HTMLElement): void {
    detail.style.translate = '';
    const row = this.element.parentElement?.getBoundingClientRect();
    if (!row) return;
    const box = detail.getBoundingClientRect();
    const shift = Math.max(row.left - box.left, 0) || Math.min(row.right - box.right, 0);
    if (shift) detail.style.translate = `calc(var(--from, 0px) + ${shift}px)`;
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
    const cameras = cameraTiles(seats.filter(({ camera }) => camera).map(({ person }) => person));
    seats.forEach((seat, index) => {
      const { id, self } = seat.person;
      let figure = this.#figures.get(id);
      if (!figure) {
        const { actions } = this;
        figure = new Figure(self, actions && (() => actions.onSelect(id)));
        this.#figures.set(id, figure);
        // In the document before its camera starts, or the video would not play.
        this.list.insertBefore(figure.element, this.#free[0] ?? null);
      }
      figure.update(seat, index, cameras.get(id));
    });
    while (this.#free.length > freeSeats) this.#free.pop()?.remove();
    while (this.#free.length < freeSeats) {
      const seat = this.#freeSeat(this.#free.length === 0);
      this.#free.push(seat);
      this.list.append(seat);
    }
    const first = this.#free[0]?.querySelector('button');
    if (first) first.ariaLabel = inviteLabel;
    const total = seats.length + freeSeats;
    const stage = cameras.size > 0;
    this.list.classList.toggle('stage', stage);
    this.list.classList.toggle('rows', !stage && total > 4);
    this.list.classList.toggle('full', !stage && total === 4);
    if (stage) {
      // The small window divides its height between these.
      const rows = count(cameras, 'wide') + Math.ceil(count(cameras, 'half') / 2);
      this.list.style.setProperty('--rows', String(rows));
      this.list.dataset.cameras = String(cameras.size);
    }
    this.list.classList.toggle('inset', count(cameras, 'inset') > 0);
    this.list.classList.toggle('bench', stage && (seats.length > cameras.size || freeSeats > 0));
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
