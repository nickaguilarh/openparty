export interface PlayerState {
  paused: boolean;
  positionMs: number;
  rate: number;
  /** Infinity for live streams. */
  durationMs: number;
  /** True while there is not enough video loaded to continue. */
  stalled: boolean;
  /** True while the player is jumping to another position. */
  seeking: boolean;
  ended: boolean;
}

/** Controls the video player of one site. */
export interface PlayerAdapter {
  /** Size of the video on screen, used to pick between frames. 0 when there is none. */
  visibleArea(): number;
  getState(): PlayerState | undefined;
  /** Rejects with `NotAllowedError` when the browser wants a click first. */
  play(): Promise<void>;
  pause(): void;
  seek(positionMs: number): void;
  setRate(rate: number): void;
  /** Lowers the film's volume while someone speaks. 1 restores it. */
  setVolumeFactor(factor: number): void;
  isAdPlaying(): boolean;
  /** Called when playback changes, whoever caused it. */
  onChange(callback: () => void): void;
  destroy(): void;
}

/** What the extension knows about a site without opening it. */
export interface Site {
  id: string;
  name: string;
  /** `experimental` until the checklist in docs/MANUAL_TESTS.md passes. */
  status: 'tested' | 'experimental';
  matches(url: URL): boolean;
  /** Same ID means same video, even when the addresses differ. */
  getVideoId(url: URL): string | undefined;
  /** A clean address to send to guests, without tracking parameters. */
  shareUrl(url: URL): string;
  /** Other domains that host the player inside a frame. */
  playerOrigins?: string[];
  createAdapter(): PlayerAdapter;
}
