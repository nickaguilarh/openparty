import type { ChatEntry } from '@openparty/protocol';
import type { Browser } from 'wxt/browser';
import type { PartyView, ToUi } from '../messages.ts';

/** One page that shows the party. Sends it only what changed since the last time. */
export class UiPort {
  /** It wants the connection details as they change. */
  log = false;
  /** It said how it shows streams, so what it needs has started. */
  greeted = false;
  #sent = new Map<ToUi['type'], string>();
  #lastChat: ChatEntry | undefined;

  constructor(
    readonly port: Browser.runtime.Port,
    readonly isPopup: boolean,
  ) {}

  send(message: ToUi): void {
    try {
      this.port.postMessage(message);
    } catch {
      // It is closing, and its disconnection is on the way.
    }
  }

  /** Sends a message unless it says the same as the last one of its type. */
  update(message: ToUi): void {
    const text = JSON.stringify(message);
    if (this.#sent.get(message.type) === text) return;
    this.#sent.set(message.type, text);
    this.send(message);
  }

  show(view: PartyView, faces: Record<string, string>, chat: readonly ChatEntry[]): void {
    // Before the people they belong to, so nobody is drawn without their picture first.
    this.update({ type: 'faces', faces });
    this.update({ type: 'view', view });
    // The oldest messages are dropped, so a count would not tell which ones are new.
    const entries = chat.slice(this.#lastChat ? chat.lastIndexOf(this.#lastChat) + 1 : 0);
    if (entries.length === 0) return;
    this.#lastChat = entries.at(-1);
    this.send({ type: 'chat', entries });
  }
}
