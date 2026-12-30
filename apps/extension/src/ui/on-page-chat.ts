import { browser } from 'wxt/browser';
import { SIDEBAR_FLOATING, SIDEBAR_MOVE, SIDEBAR_TOGGLE } from '../messages.ts';

const OPEN = { width: '320px', height: 'min(560px,calc(100vh - 220px))' };
const CLOSED = { width: '60px', height: '60px' };
const FRAME =
  'position:fixed;border:0;z-index:2147483647;color-scheme:normal;background:transparent;';
const POSITION_KEY = 'chatPlace';
/**
 * Where the chat sits: how far from the right edge, and how far down its middle is. It starts
 * half way down the window, and opens from there towards both ends.
 */
const START: { middle: number | undefined; right: number } = { middle: undefined, right: 12 };
const RAIN_WIDTH = 220;
/** Players keep their controls at the bottom, so reactions start above them. */
const CONTROLS = 72;

const within = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max));

/** The largest player on the page, or the whole window when it cannot be found. */
function videoArea(): { left: number; top: number; right: number; bottom: number } {
  const view = {
    left: 0,
    top: 0,
    right: document.documentElement.clientWidth,
    bottom: innerHeight,
  };
  let best = view;
  let size = 0;
  for (const element of document.querySelectorAll('video, iframe')) {
    const rect = element.getBoundingClientRect();
    const seen = {
      left: Math.max(view.left, rect.left),
      top: Math.max(view.top, rect.top),
      right: Math.min(view.right, rect.right),
      bottom: Math.min(view.bottom, rect.bottom),
    };
    const area = Math.max(0, seen.right - seen.left) * Math.max(0, seen.bottom - seen.top);
    if (area <= size) continue;
    best = seen;
    size = area;
  }
  return best;
}

/**
 * Places the chat over the video, and the layer where reactions float. Both are extension pages
 * in frames, so the site cannot read them and does not see what is typed. The chat starts clear
 * of the bottom of the window, where players put their controls, and can be dragged elsewhere.
 */
export class OnPageChat {
  readonly #host = document.createElement('openparty-chat');
  readonly #frame = document.createElement('iframe');
  readonly #rain = document.createElement('iframe');
  #position = START;
  #open = false;
  #visible = false;
  /** A video from the chat frame is floating in Picture in Picture. */
  #floating = false;
  /** The full-screen element that nothing can be put inside, while the chat is drawn above it. */
  #above: Element | null = null;

  readonly #onMessage = (event: MessageEvent) => {
    if (event.source !== this.#frame.contentWindow || typeof event.data !== 'object') return;
    const data = event.data as Record<string, unknown> | null;
    const open = data?.[SIDEBAR_TOGGLE];
    if (typeof open === 'boolean') {
      this.#open = open;
      this.#place();
    }
    const floating = data?.[SIDEBAR_FLOATING];
    if (typeof floating === 'boolean') this.#floating = floating;
    const move = data?.[SIDEBAR_MOVE] as { dx?: unknown; dy?: unknown; done?: unknown } | undefined;
    if (typeof move?.dx === 'number' && typeof move.dy === 'number') {
      this.#move(move.dx, move.dy);
      if (move.done === true) void browser.storage.local.set({ [POSITION_KEY]: this.#position });
    }
  };

  constructor() {
    this.#frame.title = 'OpenParty';
    this.#rain.title = 'OpenParty';
    this.#rain.tabIndex = -1;
    this.#rain.setAttribute('aria-hidden', 'true');
    // Any origin: in Chrome the frame's address changes, so it does not match where it lands.
    this.#frame.allow = 'picture-in-picture *';
    // The chat comes after the reactions, so it stays above them.
    this.#host.attachShadow({ mode: 'closed' }).append(this.#rain, this.#frame);
    this.#place();
    window.addEventListener('message', this.#onMessage);
    void this.#restore();
  }

  setVisible(visible: boolean): void {
    this.#visible = visible;
    if (visible) this.keepVisible();
    else {
      this.#raise(null);
      this.#host.remove();
    }
  }

  /** In full screen, only what is inside the full-screen element or above it can be seen. */
  keepVisible(): void {
    if (!this.#visible) return;
    this.#placeRain();
    const full = document.fullscreenElement;
    // A video or a frame shows nothing put inside it, so those are covered from the top layer.
    const sealed = full?.localName === 'video' || full?.localName === 'iframe';
    const parent = full && !sealed ? full : document.documentElement;
    // A chat that left the page took its floating video with it.
    if (!this.#host.isConnected) this.#floating = false;
    // Moving keeps the frames as they are, where the browser can; appending reloads them.
    const mover = parent as Element & { moveBefore?: (node: Node, child: Node | null) => void };
    // A reload would lose the video floating from the chat, so until it closes the chat stays
    // where it is, and is covered like any other when something else goes full screen.
    const stay = this.#floating && !mover.moveBefore;
    if (stay || this.#host.parentElement === parent) {
      const covered = full && (sealed || !full.contains(this.#host));
      this.#raise(covered ? full : null);
      return;
    }
    if (!this.#frame.src) {
      this.#frame.src = browser.runtime.getURL('/sidebar.html');
      this.#rain.src = browser.runtime.getURL('/reactions.html');
    }
    if (this.#host.isConnected && mover.moveBefore) mover.moveBefore(this.#host, null);
    else parent.append(this.#host);
    this.#raise(sealed ? full : null);
    this.#placeRain();
  }

  /**
   * A popover shown after something went full screen is drawn over it, but gets no clicks. So
   * only the reactions are shown there: a chat that cannot be pressed would be in the way.
   */
  #raise(full: Element | null): void {
    if (full === this.#above || !this.#host.showPopover) return;
    this.#above = full;
    this.#frame.hidden = full !== null;
    // Removing the attribute closes it. Its styles would hide the chat under the page otherwise.
    this.#host.removeAttribute('popover');
    this.#host.removeAttribute('style');
    if (!full) return;
    this.#host.popover = 'manual';
    this.#host.style.cssText =
      'position:fixed;inset:0 auto auto 0;width:0;height:0;margin:0;border:0;padding:0;' +
      'overflow:visible;background:transparent;';
    this.#host.showPopover();
  }

  remove(): void {
    this.#above = null;
    window.removeEventListener('message', this.#onMessage);
    this.#host.remove();
  }

  async #restore(): Promise<void> {
    const stored = (await browser.storage.local.get(POSITION_KEY))[POSITION_KEY] as
      | { middle?: unknown; right?: unknown }
      | undefined;
    if (!Number.isFinite(stored?.middle) || !Number.isFinite(stored?.right)) return;
    this.#position = { middle: Number(stored?.middle), right: Number(stored?.right) };
    this.#place();
  }

  #place(): void {
    const { width, height } = this.#open ? OPEN : CLOSED;
    const { middle, right } = this.#position;
    const down = middle === undefined ? '50vh' : `${middle}px`;
    // Kept inside the window, even after it shrinks or the chat opens near an edge.
    this.#frame.style.cssText =
      `${FRAME}width:${width};height:${height};border-radius:20px;` +
      `top:clamp(0px,calc(${down} - ${height} / 2),calc(100vh - ${height}));` +
      `right:clamp(0px,${right}px,calc(100vw - ${width}));`;
    this.#placeRain();
  }

  #move(dx: number, dy: number): void {
    const box = this.#frame.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    this.#position = {
      middle: within(box.top + dy, innerHeight - box.height) + box.height / 2,
      right: within(width - box.right - dx, width - box.width),
    };
    this.#place();
  }

  /** Down the right side of the film, or beside the chat or its bubble when in the way. */
  #placeRain(): void {
    const video = videoArea();
    const chat = this.#frame.getBoundingClientRect();
    let right = video.right;
    if (chat.left < right && chat.right > right - RAIN_WIDTH) {
      right = Math.max(video.left + RAIN_WIDTH, chat.left);
    }
    const width = Math.min(RAIN_WIDTH, right - video.left);
    const height = Math.max(0, video.bottom - CONTROLS - video.top);
    const style =
      `${FRAME}pointer-events:none;left:${right - width}px;top:${video.top}px;` +
      `width:${width}px;height:${height}px;`;
    if (this.#rain.getAttribute('style') !== style) this.#rain.setAttribute('style', style);
  }
}
