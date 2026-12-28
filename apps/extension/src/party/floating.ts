import type { ChatEntry } from '@openparty/protocol';
import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { $, h } from '../ui/dom.ts';
import { readableColor } from '../ui/people.ts';
import { Row, type Seat } from '../ui/row.ts';

interface PictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}
const api = (): PictureInPicture | undefined =>
  (window as { documentPictureInPicture?: PictureInPicture }).documentPictureInPicture;

export interface FloatingView {
  seats: Seat[];
  /** Shown instead of the last message, when the party is waiting. */
  notice: string | undefined;
  message: ChatEntry | undefined;
  call: { inCall: boolean; mic: boolean; camera: boolean };
}
interface FloatingActions {
  onMic: () => void;
  onCamera: () => void;
}

const icon = (from: string) => $(from).querySelector('svg')?.cloneNode(true);
const tool = (from: string, onClick: () => void) => {
  const button = h('button', { type: 'button' }, icon(from));
  button.addEventListener('click', onClick);
  return button;
};
const label = (button: HTMLElement, text: string) => {
  button.ariaLabel = text;
  button.title = text;
};

/**
 * Picture in Picture: a small window with your friends that stays above everything, including
 * full-screen video. Chrome has it. Browsers without it do not show the button.
 */
export class Floating {
  static readonly supported = api() !== undefined;
  #window: Window | undefined;
  #row: Row | undefined;
  readonly #top = h('p');
  readonly #mic: HTMLButtonElement;
  readonly #camera: HTMLButtonElement;

  constructor(
    actions: FloatingActions,
    private readonly onOpen: () => void,
  ) {
    this.#mic = tool('mic', actions.onMic);
    this.#camera = tool('camera', actions.onCamera);
  }

  /** Must be called from a click. */
  async toggle(): Promise<void> {
    if (this.#window) {
      this.close();
      return;
    }
    const floating = await api()?.requestWindow({ width: 360, height: 220 });
    if (!floating) return;
    this.#window = floating;
    const page = floating.document;
    page.documentElement.lang = document.documentElement.lang;
    page.title = 'OpenParty';
    for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) {
      page.head.append(sheet.cloneNode(true));
    }
    const people = h('ul', { className: 'people' });
    const back = tool('float', () => {
      this.close();
      window.focus();
    });
    label(back, t('backToWindow'));
    page.body.className = 'op pip';
    page.body.append(
      h('div', { className: 'top' }, this.#top),
      people,
      h('div', { className: 'tools' }, this.#mic, this.#camera, back),
    );
    this.#row = new Row(people);
    floating.addEventListener('pagehide', () => {
      this.#row?.update([]);
      this.#row = undefined;
      this.#window = undefined;
    });
    this.onOpen();
  }

  update({ seats, notice, message, call }: FloatingView): void {
    if (!this.#row) return;
    this.#row.update(seats);
    this.#top.replaceChildren(...this.#topText(notice, message, seats));
    label(this.#mic, t(call.inCall ? 'microphone' : 'joinCall'));
    label(this.#camera, t('camera'));
    this.#camera.hidden = !call.inCall;
    this.#mic.ariaPressed = call.inCall ? String(call.mic) : null;
    this.#camera.ariaPressed = String(call.camera);
  }

  close(): void {
    this.#window?.close();
  }

  #topText(notice: string | undefined, message: ChatEntry | undefined, seats: Seat[]) {
    if (notice) return [notice];
    if (!message) return [];
    const author: PersonView | undefined = seats.find(
      ({ person }) => person.id === message.from,
    )?.person;
    const name = h('b', {}, author?.name ?? message.name);
    name.style.setProperty('--c', author?.color ?? readableColor(undefined));
    return [name, ' ', message.text];
  }
}
