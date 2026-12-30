import type { ChatEntry, Profile } from '@openparty/protocol';
import { type Browser, browser } from 'wxt/browser';
import type { EndReason, FromUi, PartyView, PersonView, ToUi } from '../messages.ts';
import type { PartyService } from '../party/service.ts';
import type { Settings } from '../settings.ts';
import { ChatMedia } from './chat-media.ts';

type Handler<T extends ToUi['type']> = (message: Extract<ToUi, { type: T }>) => void;
type Handlers = { [T in ToUi['type']]?: Set<(message: never) => void> };

/** The party's own page, where the browser lets us reach it. */
const partyPage = (): PartyService | undefined => {
  if (import.meta.env.BROWSER === 'safari') return undefined;
  const views = browser.extension.getViews?.() as unknown as (typeof globalThis)[];
  return views?.find((view) => view.location.pathname === '/offscreen.html')?.openParty;
};

/** The party as a page of ours sees it: everything it knows, and how to ask for changes. */
export class PartyClient {
  view: PartyView | undefined;
  readonly chat: ChatEntry[] = [];
  settings: Settings | undefined;
  profile: Profile | undefined;
  /** Set once the party is over for us. */
  ended: EndReason | undefined;

  readonly #port: Browser.runtime.Port;
  #handlers: Handlers = {};
  #faces: Record<string, string> = {};
  #media: ChatMedia | undefined;

  /**
   * `onLost` runs when the party stops answering without having ended. `showsCameras` is for the
   * chat over the video, the only page that shows cameras and can open one.
   */
  constructor(name: string, onLost: () => void, showsCameras = false) {
    this.#port = browser.runtime.connect({ name });
    this.#port.onMessage.addListener((message: ToUi) => this.#receive(message));
    this.#port.onDisconnect.addListener(() => {
      this.#media?.close();
      if (!this.ended) onLost();
    });
    if (!showsCameras) return;
    const direct = partyPage() !== undefined;
    if (!direct)
      this.#media = new ChatMedia(
        (message) => this.send(message),
        () => this.#redraw(),
      );
    this.send({ type: 'hello', media: direct ? 'direct' : 'hop' });
  }

  /** This page opens the microphone and camera, so the browser asks when it does. */
  get capturesHere(): boolean {
    return this.#media !== undefined;
  }

  get self(): PersonView | undefined {
    return this.view?.people.find((person) => person.self);
  }

  /** The picture of someone who is `onCamera`. */
  camera(person: PersonView): MediaStream | undefined {
    if (!person.onCamera) return undefined;
    if (!this.#media) return partyPage()?.cameras.get(person.id);
    return person.self ? this.#media.ownCamera : this.#media.cameras.get(person.id);
  }

  send(message: FromUi): void {
    try {
      this.#port.postMessage(message);
    } catch {
      // The party is over, and the page is about to say so.
    }
  }

  /** `view`, `faces` and `chat` are already in this object when the handler runs. */
  on<T extends ToUi['type']>(type: T, handler: Handler<T>): void {
    const handlers = this.#handlers[type] ?? new Set();
    this.#handlers[type] = handlers;
    handlers.add(handler as (message: never) => void);
  }

  close(): void {
    this.#media?.close();
    this.#port.disconnect();
  }

  #receive(message: ToUi): void {
    if (message.type === 'faces') this.#faces = message.faces;
    if (message.type === 'view') this.view = this.#withFaces(message.view);
    if (message.type === 'chat') this.chat.push(...message.entries);
    if (message.type === 'settings') {
      this.settings = message.settings;
      this.profile = message.profile;
    }
    if (message.type === 'ended') this.ended = message.reason;
    this.#media?.receive(message);
    this.#emit(message);
  }

  #emit(message: ToUi): void {
    for (const handler of this.#handlers[message.type] ?? []) handler(message as never);
  }

  /** A camera arrived or went without a change in the party. */
  #redraw(): void {
    if (this.view) this.#emit({ type: 'view', view: this.view });
  }

  #withFaces(view: PartyView): PartyView {
    const people = view.people.map((person) => {
      const avatar = this.#faces[person.id];
      return avatar ? { ...person, avatar } : person;
    });
    return { ...view, people };
  }
}
