import { t } from '../i18n.ts';
import { VideoFloat, type VideoFloatView } from '../party/video-float.ts';
import type { PartyClient } from './party-client.ts';
import { readableColor } from './people.ts';
import { personName, personState, statusText } from './status.ts';

/** The Picture in Picture button of the chat. Browsers without it do not show the button. */
export class Floating {
  readonly #video: VideoFloat | undefined;

  constructor(
    private readonly client: PartyClient,
    button: HTMLButtonElement,
    onFloating: (floating: boolean) => void,
  ) {
    button.hidden = !VideoFloat.supported;
    if (!VideoFloat.supported) return;
    const video = new VideoFloat((floating) => {
      button.ariaPressed = String(floating);
      onFloating(floating);
    });
    this.#video = video;
    button.addEventListener('click', () => void video.toggle());
  }

  /** `open` is whether the button can be pressed, and so whether a picture must be ready. */
  update(open: boolean): void {
    if (this.#video && (open || this.#video.floating)) this.#video.update(this.#view());
  }

  close(): void {
    this.#video?.close();
  }

  #view(): VideoFloatView {
    const { view, chat } = this.client;
    if (!view) return { people: [], notice: undefined, message: undefined, micOff: undefined };
    const { people, call } = view;
    const message = chat.at(-1);
    const author = people.find(({ id }) => id === message?.from);
    return {
      people: people.map((person) => ({
        id: person.id,
        name: personName(person),
        color: person.color,
        self: person.self,
        avatar: person.avatar,
        state: person.presence === 'ready' ? undefined : personState(person, call.inCall),
        speaking: person.speaking,
        camera: this.client.camera(person),
        reaction: person.reaction,
      })),
      notice: view.status.kind === 'waiting' ? statusText(view).text : undefined,
      message: message && {
        key: `${message.from}/${message.id}`,
        name: author ? personName(author) : message.name,
        color: author?.color ?? readableColor(undefined),
        text: message.text,
      },
      micOff: call.inCall && !call.mic ? t('floatMicOff') : undefined,
    };
  }
}
