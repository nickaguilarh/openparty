import { browser } from 'wxt/browser';
import { SIDEBAR_CLOSE, SIDEBAR_COVER, SIDEBAR_FLOATING, SIDEBAR_TOGGLE } from '../messages.ts';

const WIDTH = 320;
/** On narrower pages the chat covers the film: shrinking it would leave too little. */
const NARROWEST_PAGE = 800;
const OPEN = `top:0;right:0;width:${WIDTH}px;height:100%;`;
/** Folded away, only a tab on the edge is left. */
const CLOSED = 'top:50%;right:0;width:44px;height:68px;transform:translateY(-50%);';
/** For a dialog in the center of the page. The chat stays at its side, drawn by the frame. */
const COVER = 'inset:0;width:100%;height:100%;';
const FRAME =
  'position:fixed;border:0;margin:0;padding:0;z-index:2147483647;color-scheme:normal;' +
  'background:transparent;';
const RAIN_WIDTH = 220;
/** Players keep their controls at the bottom, so reactions start above them. */
const CONTROLS = 72;

/** The largest player on the page. */
function largestPlayer(): { element: Element; area: DOMRect } | undefined {
  let best: { element: Element; area: DOMRect } | undefined;
  let size = 0;
  for (const element of document.querySelectorAll('video, iframe')) {
    const area = element.getBoundingClientRect();
    const seen =
      Math.max(0, Math.min(innerWidth, area.right) - Math.max(0, area.left)) *
      Math.max(0, Math.min(innerHeight, area.bottom) - Math.max(0, area.top));
    if (seen <= size) continue;
    best = { element, area };
    size = seen;
  }
  return best;
}

/** Where the film is, or the whole window when it cannot be found. */
function videoArea(): { left: number; top: number; right: number; bottom: number } {
  const width = document.documentElement.clientWidth;
  const area = largestPlayer()?.area;
  if (!area) return { left: 0, top: 0, right: width, bottom: innerHeight };
  return {
    left: Math.max(0, area.left),
    top: Math.max(0, area.top),
    right: Math.min(width, area.right),
    bottom: Math.min(innerHeight, area.bottom),
  };
}

const spansWindow = (element: Element) =>
  element.getBoundingClientRect().width >= innerWidth * 0.95;

/** Fixed and absolute layers do not follow the page's margin. */
const onItsOwn = (element: Element) => /fixed|absolute/.test(getComputedStyle(element).position);

const depth = (element: Element) => {
  let steps = 0;
  for (let each = element.parentElement; each; each = each.parentElement) steps++;
  return steps;
};

/**
 * What may have to get narrower besides the page, outermost first: what reaches the right edge,
 * where the chat goes, and whatever holds the player. In full screen, what fills the screen.
 */
function layers(full: Element | null): Element[] {
  if (full && full !== document.documentElement) return [...full.children];
  const found = new Set<Element>(document.body?.children);
  for (const y of [1, innerHeight / 2, innerHeight - 1]) {
    for (const each of document.elementsFromPoint(innerWidth - 1, y)) found.add(each);
  }
  for (let each = largestPlayer()?.element; each; each = each.parentElement ?? undefined) {
    found.add(each);
  }
  found.delete(document.documentElement);
  return [...found].sort((a, b) => depth(a) - depth(b));
}

/** Narrows the site to make room for the chat, and can put everything back as it was. */
class Room {
  #changed = new Map<HTMLElement, [property: string, value: string, priority: string][]>();
  #full: Element | null = null;

  update(wanted: boolean, host: Element): void {
    const full = document.fullscreenElement;
    // What was narrowed for one layout is wrong in another.
    const stale = !wanted || full !== this.#full;
    let changed = stale && this.#restore();
    this.#full = full;
    if (wanted) {
      changed = this.#set(document.documentElement, { 'margin-right': `${WIDTH}px` }) || changed;
      const narrower = `calc(100% - ${WIDTH}px)`;
      const covering = full !== null && full !== document.documentElement;
      for (const layer of layers(full)) {
        if (layer === host || !(layer instanceof HTMLElement) || this.#changed.has(layer)) continue;
        // Measured one at a time: what sits inside a narrowed layer no longer spans the window.
        if (!spansWindow(layer) || !(covering || onItsOwn(layer))) continue;
        changed =
          this.#set(layer, { width: narrower, 'max-width': narrower, 'min-width': '0' }) || changed;
      }
    }
    // Players that size themselves from a script measure again.
    if (changed) window.dispatchEvent(new Event('resize'));
  }

  #set(element: HTMLElement, styles: Record<string, string>): boolean {
    if (this.#changed.has(element)) return false;
    this.#changed.set(
      element,
      Object.keys(styles).map((property) => [
        property,
        element.style.getPropertyValue(property),
        element.style.getPropertyPriority(property),
      ]),
    );
    for (const [property, value] of Object.entries(styles)) {
      element.style.setProperty(property, value, 'important');
    }
    return true;
  }

  #restore(): boolean {
    const any = this.#changed.size > 0;
    for (const [element, styles] of this.#changed) {
      for (const [property, value, priority] of styles) {
        element.style.setProperty(property, value, priority);
      }
    }
    this.#changed.clear();
    return any;
  }
}

/**
 * Puts the chat at the side of the video, and the layer where reactions float. Both are
 * extension pages in frames, so the site cannot read them and does not see what is typed. The
 * site gets narrower while the chat is open, so the film stays whole.
 */
export class OnPageChat {
  readonly #host = document.createElement('openparty-chat');
  readonly #frame = document.createElement('iframe');
  readonly #rain = document.createElement('iframe');
  readonly #room = new Room();
  #open = false;
  #covering = false;
  #visible = false;
  /** A video from the chat frame is floating in Picture in Picture. */
  #floating = false;
  /** The full-screen element that nothing can be put inside, while the chat is drawn above it. */
  #above: Element | null = null;

  readonly #onMessage = (event: MessageEvent) => {
    if (event.source !== this.#frame.contentWindow || typeof event.data !== 'object') return;
    const data = event.data as Record<string, unknown> | null;
    const floating = data?.[SIDEBAR_FLOATING];
    if (typeof floating === 'boolean') this.#floating = floating;
    if (data?.[SIDEBAR_CLOSE] === true) return this.remove();
    const covering = data?.[SIDEBAR_COVER];
    if (typeof covering === 'boolean') this.#covering = covering;
    const open = data?.[SIDEBAR_TOGGLE];
    if (typeof open === 'boolean') this.#open = open;
    this.#place();
    this.#fit();
    this.#placeRain();
  };

  constructor() {
    this.#frame.title = 'OpenParty';
    this.#rain.title = 'OpenParty';
    this.#rain.tabIndex = -1;
    this.#rain.setAttribute('aria-hidden', 'true');
    // Any origin: in Chrome the frame's address changes, so it does not match where it lands.
    this.#frame.allow =
      'camera *; microphone *; autoplay *; picture-in-picture *; clipboard-write *';
    // The chat comes after the reactions, so it stays above them.
    this.#host.attachShadow({ mode: 'closed' }).append(this.#rain, this.#frame);
    this.#place();
    window.addEventListener('message', this.#onMessage);
  }

  show(): void {
    this.#visible = true;
    this.keepVisible();
  }

  /** In full screen, only what is inside the full-screen element or above it can be seen. */
  keepVisible(): void {
    if (!this.#visible) return;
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
    } else {
      if (!this.#frame.src) {
        this.#frame.src = browser.runtime.getURL('/sidebar.html');
        this.#rain.src = browser.runtime.getURL('/reactions.html');
      }
      if (this.#host.isConnected && mover.moveBefore) mover.moveBefore(this.#host, null);
      else parent.append(this.#host);
      this.#raise(sealed ? full : null);
    }
    this.#fit();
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
    this.#visible = false;
    window.removeEventListener('message', this.#onMessage);
    this.#host.remove();
    this.#fit();
  }

  #fit(): void {
    const beside =
      this.#visible && this.#open && !this.#frame.hidden && innerWidth >= NARROWEST_PAGE;
    this.#room.update(beside, this.#host);
  }

  #place(): void {
    const place = this.#covering ? COVER : this.#open ? OPEN : CLOSED;
    this.#frame.style.cssText = FRAME + place;
  }

  /** Down the right side of the film, or beside the chat or its tab when they are in the way. */
  #placeRain(): void {
    const video = videoArea();
    const chat = this.#frame.getBoundingClientRect();
    let right = video.right;
    if (this.#covering) return;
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
