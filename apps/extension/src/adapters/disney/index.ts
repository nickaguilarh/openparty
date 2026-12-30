import { GenericAdapter } from '../generic/index.ts';
import { isAnyVisible, isOn, isVisible } from '../host.ts';
import type { Site } from '../types.ts';
import { TimelineClock } from './clock.ts';

const PROMO = '.overlay_interstitials__promo_skip_button';
// The badge element is always in the player, and only draws inside it during an ad.
const AD_BADGE = '.ad-badge-overlay--container, .ad-badge-overlay__content--time-display';
const TIME_BAR = '[data-qa="progress-bar.seekableRange"][aria-valuenow]';
const SEARCH_INTERVAL_MS = 3000;

/** The player keeps its parts in open shadow roots, one inside another. */
function findInShadows(root: ParentNode, selector: string): Element | null {
  const found = root.querySelector(selector);
  if (found) return found;
  for (const element of root.querySelectorAll('*')) {
    const inner = element.shadowRoot && findInShadows(element.shadowRoot, selector);
    if (inner) return inner;
  }
  return null;
}

class DisneyAdapter extends GenericAdapter {
  #clock = new TimelineClock();
  #timed: HTMLVideoElement | undefined;
  #length: number | undefined;
  #bar: Element | null = null;
  #searchedAtMs = Number.NEGATIVE_INFINITY;
  // Read at the moment the figure changes, when it is closest to the truth.
  #observer = new MutationObserver(() => this.video && this.#readTimeBar(this.video));

  override isAdPlaying(): boolean {
    if (isAnyVisible(PROMO)) return true;
    return [...document.querySelectorAll('ad-badge-overlay')].some((badge) =>
      [...(badge.shadowRoot?.querySelectorAll(AD_BADGE) ?? [])].some(isVisible),
    );
  }

  override destroy(): void {
    this.#observer.disconnect();
    // Looked up again, and observed again, if the party takes this video back.
    this.#bar = null;
    super.destroy();
  }

  override seek(positionMs: number): void {
    const offset = this.#clock.offset ?? 0;
    if (this.video) this.video.currentTime = Math.max(0, positionMs / 1000 - offset);
  }

  /** The page holds a second, hidden video. */
  protected override isUsable(video: HTMLVideoElement): boolean {
    return isVisible(video);
  }

  protected override readPositionMs(video: HTMLVideoElement): number {
    this.#readTimeBar(video);
    return (video.currentTime + (this.#clock.offset ?? 0)) * 1000;
  }

  protected override readDurationMs(video: HTMLVideoElement): number {
    this.#readTimeBar(video);
    // Without the bar the video reports no end, and only play and pause are kept in step.
    return (this.#length ?? video.duration) * 1000;
  }

  #readTimeBar(video: HTMLVideoElement): void {
    // An ad brings its own times, and may leave the video's clock elsewhere.
    if (video !== this.#timed || this.isAdPlaying()) {
      this.#timed = video;
      this.#forget();
      if (this.isAdPlaying()) return;
    }
    const bar = this.#findBar();
    const shown = Number(bar?.getAttribute('aria-valuenow') ?? Number.NaN);
    const length = Number(bar?.getAttribute('aria-valuemax') ?? Number.NaN);
    // A bar that stops at 100 would be counting percent, not seconds.
    if (!Number.isFinite(shown) || !(length > 100)) return;
    // Another length means another episode.
    if (this.#length !== undefined && Math.abs(length - this.#length) > 5) this.#forget();
    this.#length = length;
    if (!video.seeking) this.#clock.read(shown, video.currentTime);
  }

  #forget(): void {
    this.#clock.reset();
    this.#length = undefined;
  }

  #findBar(): Element | null {
    if (this.#bar?.isConnected) return this.#bar;
    if (performance.now() - this.#searchedAtMs < SEARCH_INTERVAL_MS) return null;
    this.#searchedAtMs = performance.now();
    this.#bar = findInShadows(document, TIME_BAR);
    this.#observer.disconnect();
    if (this.#bar) this.#observer.observe(this.#bar, { attributeFilter: ['aria-valuenow'] });
    return this.#bar;
  }
}

const getVideoId = (url: URL) =>
  /\/(?:play|video)\/([0-9a-f-]{20,})/i.exec(url.pathname)?.[1]?.toLowerCase();

export const disney: Site = {
  id: 'disney',
  name: 'Disney+',
  status: 'experimental',
  matches: (url) => isOn(url, 'disneyplus.com'),
  getVideoId,
  shareUrl: (url) => {
    const id = getVideoId(url);
    return id ? `https://www.disneyplus.com/play/${id}` : 'https://www.disneyplus.com/';
  },
  createAdapter: () => new DisneyAdapter(),
};
