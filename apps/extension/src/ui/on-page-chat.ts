import { browser } from 'wxt/browser';
import { SIDEBAR_TOGGLE } from '../messages.ts';

const OPEN = 'width:320px;height:min(560px,calc(100vh - 220px));';
const CLOSED = 'width:52px;height:52px;';
const BASE =
  'position:fixed;top:72px;right:12px;border:0;border-radius:14px;z-index:2147483647;' +
  'color-scheme:normal;background:transparent;';

/**
 * Places the chat over the video. The chat itself is an extension page in a frame, so the
 * site cannot read it and does not see what is typed. It stays clear of the bottom of the
 * window, where players put their controls.
 */
export class OnPageChat {
  readonly #host = document.createElement('openparty-chat');
  readonly #frame = document.createElement('iframe');
  #visible = false;
  readonly #onMessage = (event: MessageEvent) => {
    if (event.source !== this.#frame.contentWindow || typeof event.data !== 'object') return;
    const open = (event.data as Record<string, unknown> | null)?.[SIDEBAR_TOGGLE];
    if (typeof open === 'boolean') this.#frame.style.cssText = BASE + (open ? OPEN : CLOSED);
  };

  constructor() {
    this.#frame.title = 'OpenParty';
    this.#frame.style.cssText = BASE + CLOSED;
    this.#host.attachShadow({ mode: 'closed' }).append(this.#frame);
    window.addEventListener('message', this.#onMessage);
  }

  setVisible(visible: boolean): void {
    this.#visible = visible;
    if (visible) this.keepVisible();
    else this.#host.remove();
  }

  /** Only the full-screen element and what is inside it can be seen in full screen. */
  keepVisible(): void {
    if (!this.#visible) return;
    const full = document.fullscreenElement;
    const parent = full && full.localName !== 'video' ? full : document.documentElement;
    if (this.#host.parentElement === parent) return;
    if (!this.#frame.src) this.#frame.src = browser.runtime.getURL('/sidebar.html');
    parent.append(this.#host);
  }

  remove(): void {
    window.removeEventListener('message', this.#onMessage);
    this.#host.remove();
  }
}
