import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { h } from './dom.ts';
import { faceElement } from './people.ts';

export interface Seat {
  person: PersonView;
  /** Written under the name, because a picture alone must never carry the state. */
  state: string;
  camera?: MediaStream | undefined;
  speaking?: boolean;
}

interface RowActions {
  onSelect: (id: string) => void;
  onInvite: () => void;
}

// Everyone has their own height, given by their place in the row.
const HEIGHTS = [112, 128, 118, 132];

/** One person in front of the screen. Reused between updates, so video never restarts. */
class Figure {
  readonly element: HTMLLIElement;
  readonly #figure: HTMLElement;
  readonly #video = h('video', { autoplay: true, playsInline: true, muted: true });
  readonly #name = h('span', { className: 'name' });
  readonly #state = h('span', { className: 'state' });
  #face: HTMLElement | undefined;
  #faceKey = '';

  constructor(self: boolean, onSelect: (() => void) | undefined) {
    this.#figure = onSelect
      ? h('button', { type: 'button', className: 'figure' }, this.#video)
      : h('span', { className: 'figure' }, this.#video);
    if (onSelect) this.#figure.addEventListener('click', onSelect);
    this.#video.classList.toggle('mirror', self);
    this.element = h('li', { className: 'person' }, this.#figure, this.#name, this.#state);
  }

  update({ person, state, camera, speaking = false }: Seat, index: number): void {
    const { classList, style, dataset } = this.element;
    style.setProperty('--c', person.color);
    style.setProperty('--tall', `${HEIGHTS[index % HEIGHTS.length]}px`);
    dataset.presence = person.presence;
    classList.toggle('loading', person.presence !== 'ready');
    classList.toggle('cam', camera !== undefined);
    classList.toggle('speaking', speaking);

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
      figure.update(seat, index);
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
    this.list.classList.toggle('rows', total > 4);
    this.list.classList.toggle('full', total === 4);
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
