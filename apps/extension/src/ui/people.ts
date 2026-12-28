import type { ChatEntry } from '@openparty/protocol';
import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { COLORS } from '../profile/store.ts';
import { h } from './dom.ts';

/**
 * Other people choose their own color, and could send any. Only ours are known to be readable,
 * so anything else is replaced by one of them, always the same for the same color.
 */
export function readableColor(color: string | undefined): string {
  const wanted = color?.toLowerCase() ?? '';
  if (COLORS.includes(wanted)) return wanted;
  const sum = [...wanted].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return COLORS[sum % COLORS.length] ?? '#a3b5cc';
}

/** One color per seat: whoever sat down first keeps theirs, and the next takes a free one. */
export function seatColors(wanted: readonly (string | undefined)[]): string[] {
  const taken = new Set<string>();
  return wanted.map((color) => {
    const first = readableColor(color);
    const seat = taken.has(first) ? (COLORS.find((free) => !taken.has(free)) ?? first) : first;
    taken.add(seat);
    return seat;
  });
}

/** What fills a figure without a camera: the picture, or the first letter. */
export const faceElement = (person: Pick<PersonView, 'name' | 'avatar'>): HTMLElement =>
  person.avatar
    ? h('img', { src: `data:image/webp;base64,${person.avatar}`, alt: '' })
    : h('b', {}, [...person.name][0]?.toUpperCase() ?? '?');

/** Adds new messages without redrawing old ones, so screen readers announce each once. */
export class ChatList {
  #shown = new Set<string>();
  readonly #empty = h('p', { className: 'hint' }, t('chatEmpty'));

  constructor(private readonly list: HTMLElement) {
    list.append(this.#empty);
  }

  update(chat: readonly ChatEntry[], people: readonly PersonView[]): void {
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60;
    if (chat.length > 0) this.#empty.remove();
    for (const entry of chat) {
      const key = `${entry.from}/${entry.id}`;
      if (this.#shown.has(key)) continue;
      this.#shown.add(key);
      const person = people.find((candidate) => candidate.id === entry.from);
      const name = h('b', {}, person?.self ? t('you') : entry.name);
      name.style.setProperty('--c', person?.color ?? readableColor(undefined));
      this.list.append(h('p', {}, name, ' ', h('span', { dir: 'auto' }, entry.text)));
    }
    while (this.list.childElementCount > 500) this.list.firstElementChild?.remove();
    if (atBottom) this.list.scrollTop = this.list.scrollHeight;
  }
}

export function connectChatForm(form: HTMLFormElement, send: (text: string) => void): void {
  const input = form.elements.namedItem('text') as HTMLInputElement;
  input.placeholder = t('chatPlaceholder');
  input.ariaLabel = t('chatPlaceholder');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    send(text);
    input.value = '';
  });
}
