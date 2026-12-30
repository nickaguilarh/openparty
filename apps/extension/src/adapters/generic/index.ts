import type { PlayerAdapter, PlayerState, Site } from '../types.ts';

const MIN_AREA = 200 * 110;
const EVENTS = [
  'play',
  'pause',
  'seeking',
  'seeked',
  'ratechange',
  'waiting',
  'playing',
  'ended',
] as const;
const DEEP_SEARCH_INTERVAL_MS = 3000;

type ShadowReader = (element: HTMLElement) => ShadowRoot | null;

/** Chrome lets extensions read closed shadow roots; elsewhere only open ones are visible. */
const readShadow: ShadowReader = (element) => {
  const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: ShadowReader } } })
    .chrome?.dom;
  return dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
};

function* videosInShadows(root: ParentNode): Generator<HTMLVideoElement> {
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    // Only these elements and custom elements can have a shadow root.
    if (!element.localName.includes('-') && !['div', 'section', 'main'].includes(element.localName))
      continue;
    const shadow = readShadow(element);
    if (!shadow) continue;
    yield* shadow.querySelectorAll('video');
    yield* videosInShadows(shadow);
  }
}

const areaOf = (video: HTMLVideoElement): number => {
  const { width, height } = video.getBoundingClientRect();
  return width * height;
};

/** Works with the largest standard `<video>` on the page. Other adapters extend it. */
export class GenericAdapter implements PlayerAdapter {
  protected video: HTMLVideoElement | undefined;
  #callback: () => void = () => {};
  #lastDeepSearchMs = Number.NEGATIVE_INFINITY;
  #volumeFactor = 1;
  #volumeBefore = 1;
  readonly #listener = () => this.#callback();

  visibleArea(): number {
    this.#findVideo();
    return this.video ? areaOf(this.video) : 0;
  }

  getState(): PlayerState | undefined {
    this.#findVideo();
    const video = this.video;
    if (!video || video.readyState === 0) return undefined;
    return {
      paused: video.paused,
      positionMs: this.readPositionMs(video),
      rate: video.playbackRate,
      durationMs: this.readDurationMs(video),
      stalled: video.readyState < 3 || video.seeking,
      seeking: video.seeking,
      ended: video.ended,
    };
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  pause(): void {
    this.video?.pause();
  }

  seek(positionMs: number): void {
    if (this.video) this.video.currentTime = positionMs / 1000;
  }

  setRate(rate: number): void {
    if (this.video) this.video.playbackRate = rate;
  }

  setVolumeFactor(factor: number): void {
    const video = this.video;
    if (!video || factor === this.#volumeFactor) return;
    if (this.#volumeFactor === 1) this.#volumeBefore = video.volume;
    this.#volumeFactor = factor;
    video.volume = Math.min(1, this.#volumeBefore * factor);
  }

  isAdPlaying(): boolean {
    return false;
  }

  onChange(callback: () => void): void {
    this.#callback = callback;
  }

  destroy(): void {
    this.setVolumeFactor(1);
    this.#attach(undefined);
    this.#callback = () => {};
  }

  protected readPositionMs(video: HTMLVideoElement): number {
    return video.currentTime * 1000;
  }

  protected readDurationMs(video: HTMLVideoElement): number {
    return video.duration * 1000;
  }

  /** Lets an adapter rule out a video that is not the film. */
  protected isUsable(_video: HTMLVideoElement): boolean {
    return true;
  }

  protected notify(): void {
    this.#callback();
  }

  /** Lets an adapter prefer one of several videos. */
  protected candidates(): HTMLVideoElement[] {
    const videos = [...document.querySelectorAll('video')];
    if (videos.some((video) => areaOf(video) >= MIN_AREA)) return videos;
    if (performance.now() - this.#lastDeepSearchMs > DEEP_SEARCH_INTERVAL_MS) {
      this.#lastDeepSearchMs = performance.now();
      videos.push(...videosInShadows(document));
    }
    return videos;
  }

  #findVideo(): void {
    const current = this.video;
    if (current?.isConnected && areaOf(current) >= MIN_AREA && current.readyState > 0) {
      if (this.isUsable(current)) return;
    }
    const best = this.candidates()
      .filter((video) => areaOf(video) >= MIN_AREA && this.isUsable(video))
      .sort((a, b) => Number(b.readyState > 0) - Number(a.readyState > 0) || areaOf(b) - areaOf(a));
    if (best[0]) this.#attach(best[0]);
    else if (!this.video?.isConnected) this.#attach(undefined);
  }

  #attach(video: HTMLVideoElement | undefined): void {
    if (video === this.video) return;
    for (const event of EVENTS) this.video?.removeEventListener(event, this.#listener);
    this.video = video;
    this.#volumeFactor = 1;
    for (const event of EVENTS) video?.addEventListener(event, this.#listener);
  }
}

export const generic: Site = {
  id: 'generic',
  name: 'Website',
  status: 'tested',
  matches: () => true,
  getVideoId: (url) => `${url.origin}${url.pathname}${url.search}`,
  shareUrl: (url) => `${url.origin}${url.pathname}${url.search}`,
  createAdapter: () => new GenericAdapter(),
};
