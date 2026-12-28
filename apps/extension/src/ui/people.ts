import type { ChatEntry } from '@openparty/protocol';
import type { PersonView } from '../messages.ts';
import { h } from './dom.ts';

export const avatarUrl = (base64: string): string => `data:image/webp;base64,${base64}`;

export function avatarElement(person: Pick<PersonView, 'name' | 'color' | 'avatar'>): HTMLElement {
  const element = h('span', { className: 'avatar', ariaHidden: 'true' });
  element.style.setProperty('--person', person.color);
  if (person.avatar) element.append(h('img', { src: avatarUrl(person.avatar), alt: '' }));
  else element.append([...person.name][0]?.toUpperCase() ?? '?');
  return element;
}

/** Adds new messages without redrawing old ones, so screen readers announce each once. */
export class ChatList {
  #shown = new Set<string>();

  constructor(private readonly list: HTMLElement) {}

  update(chat: readonly ChatEntry[], people: readonly PersonView[]): void {
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60;
    for (const entry of chat) {
      const key = `${entry.from}/${entry.id}`;
      if (this.#shown.has(key)) continue;
      this.#shown.add(key);
      const person = people.find((candidate) => candidate.id === entry.from);
      const name = h('span', { className: 'chat-name' }, entry.name);
      name.style.setProperty('--person', person?.color ?? '#888888');
      this.list.append(
        h(
          'p',
          { className: person?.self ? 'mine' : '' },
          name,
          h('span', { className: 'chat-text', dir: 'auto' }, entry.text),
        ),
      );
    }
    while (this.list.childElementCount > 500) this.list.firstElementChild?.remove();
    if (atBottom) this.list.scrollTop = this.list.scrollHeight;
  }
}

export function connectChatForm(form: HTMLFormElement, send: (text: string) => void): void {
  const input = form.elements.namedItem('text') as HTMLInputElement;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    send(text);
    input.value = '';
  });
}
