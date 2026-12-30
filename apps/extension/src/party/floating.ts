import type { ChatEntry, Reaction } from '@openparty/protocol';
import { t } from '../i18n.ts';
import type { PersonView } from '../messages.ts';
import { $, h } from '../ui/dom.ts';
import { readableColor } from '../ui/people.ts';
import { reactionPicker } from '../ui/reactions.ts';
import { Row, type Seat } from '../ui/row.ts';
import { VideoFloat, type VideoFloatView } from './video-float.ts';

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
  /** Whose cameras are on screen, in the order of their places. */
  shown: readonly string[];
}
interface FloatingActions {
  onMic: () => void;
  onCamera: () => void;
  onReaction: (emoji: Reaction) => void;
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

/** The same party, described for the view that is drawn as a video. */
const asVideo = ({ seats, notice, message, call, shown }: FloatingView): VideoFloatView => {
  const author = seats.find(({ person }) => person.id === message?.from)?.person;
  return {
    people: seats.map(({ person, state, camera, speaking, reaction }) => ({
      reaction,
      id: person.id,
      name: person.name,
      color: person.color,
      self: person.self,
      avatar: person.avatar,
      state: person.presence === 'ready' ? undefined : state,
      speaking,
      camera,
    })),
    shown,
    notice,
    message: message && {
      key: `${message.from}/${message.id}`,
      name: author?.name ?? message.name,
      color: author?.color ?? readableColor(undefined),
      text: message.text,
    },
    micOff: call.inCall && !call.mic ? t('floatMicOff') : undefined,
  };
};

/**
 * Picture in Picture: a small window with your friends that stays above everything, including
 * full-screen video. Chrome gives us a window with its own buttons. Safari can only float a
 * video, so there the party is drawn as one. Browsers with neither do not show the button.
 */
export class Floating {
  static readonly supported = api() !== undefined || VideoFloat.supported;
  readonly #video: VideoFloat | undefined;
  #window: Window | undefined;
  #row: Row | undefined;
  readonly #top = h('p');
  readonly #mic: HTMLButtonElement;
  readonly #camera: HTMLButtonElement;
  readonly #picker: HTMLElement;
  readonly #react: HTMLButtonElement;

  constructor(
    actions: FloatingActions,
    private readonly onOpen: () => void,
  ) {
    this.#mic = tool('mic', actions.onMic);
    this.#camera = tool('camera', actions.onCamera);
    this.#picker = reactionPicker((emoji) => {
      actions.onReaction(emoji);
      // Over a window this small, the choices would hide the faces if they stayed.
      this.#showPicker(false);
    });
    this.#react = tool('react', () => this.#showPicker(Boolean(this.#picker.hidden)));
    if ('captureStream' in HTMLCanvasElement.prototype) {
      this.#video = new VideoFloat(onOpen, !api() && VideoFloat.supported);
    }
  }

  /** The pictures for the chat over the film: the one it can float, and its cameras. */
  share(): MediaStream[] {
    if (!this.#video) throw new Error('no-picture');
    return this.#video.share();
  }

  unshare(): void {
    this.#video?.unshare();
  }

  setLentFloating(on: boolean): void {
    this.#video?.setLentFloating(on);
  }

  /** Must be called from a click. */
  async toggle(): Promise<void> {
    if (!api()) return this.#video?.toggle();
    if (this.#window) {
      this.close();
      return;
    }
    const floating = await api()?.requestWindow({ width: 420, height: 320 });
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
    label(this.#react, t('reactions'));
    this.#showPicker(false);
    page.body.append(
      h('div', { className: 'top' }, this.#top),
      people,
      h('div', { className: 'tools' }, this.#picker, this.#mic, this.#camera, this.#react, back),
    );
    this.#row = new Row(people);
    floating.addEventListener('pagehide', () => {
      this.#row?.update([]);
      this.#row = undefined;
      this.#window = undefined;
    });
    this.onOpen();
  }

  #showPicker(open: boolean): void {
    this.#picker.hidden = !open;
    this.#react.ariaExpanded = String(open);
    this.#window?.document.body.classList.toggle('reacting', open);
  }

  update(view: FloatingView): void {
    this.#video?.update(asVideo(view));
    if (!this.#row) return;
    const { seats, notice, message, call } = view;
    this.#row.update(seats);
    this.#top.replaceChildren(...this.#topText(notice, message, seats));
    label(this.#mic, t(call.inCall ? 'microphone' : 'joinCall'));
    label(this.#camera, t('camera'));
    this.#camera.hidden = !call.inCall;
    this.#mic.ariaPressed = call.inCall ? String(call.mic) : null;
    this.#camera.ariaPressed = String(call.camera);
  }

  close(): void {
    this.#video?.close();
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
