import type { Playback, Presence } from '@openparty/protocol';
import type { PlayerAdapter, PlayerState } from '../adapters/types.ts';

export interface EngineTarget {
  playback: Playback;
  atMs: number;
  seq: number;
  held: boolean;
}

export interface EngineEvents {
  /** The person watching used the player's own controls. */
  onLocalChange: (playback: Playback) => void;
  onPresence: (presence: Presence) => void;
  /** The browser refuses to start the video until the person clicks the page. */
  onBlocked: (blocked: boolean) => void;
}

/** Correction starts here, so drift stays well below the 500 ms goal. */
export const START_CORRECTING_MS = 250;
export const STOP_CORRECTING_MS = 60;
/** Above this, changing speed would take too long, so jump instead. */
export const SEEK_ABOVE_MS = 2000;
const PAUSED_TOLERANCE_MS = 300;
const LOCAL_SEEK_MS = 1000;
/** The player needs a moment to react to our own commands. */
const COMMAND_SETTLE_MS = 700;
/** How long to wait for the host to confirm what the person just did. */
const CONFIRM_MS = 2000;
const STALL_REPORT_MS = 1200;
const SEEK_COOLDOWN_MS = 3000;

export const expectedPosition = (target: EngineTarget, nowMs: number): number => {
  const { paused, positionMs, rate } = target.playback;
  return paused || target.held
    ? positionMs
    : Math.max(0, positionMs + (nowMs - target.atMs) * rate);
};

/** Speeds up or slows down by 3 to 10 percent, depending on the drift. */
export const correctionRate = (driftMs: number, baseRate: number): number => {
  const strength = Math.min(0.1, Math.max(0.03, Math.abs(driftMs) / 10_000));
  return baseRate * (driftMs > 0 ? 1 - strength : 1 + strength);
};

/** Keeps one video in step with the party. */
export class SyncEngine {
  #target: EngineTarget | undefined;
  #canControl = false;
  #presence: Presence | undefined;
  #blocked = false;
  #correcting = false;
  #rate = 1;
  #commandedAtMs = Number.NEGATIVE_INFINITY;
  #seekedAtMs = Number.NEGATIVE_INFINITY;
  #seekedToMs = 0;
  #commandedPause: boolean | undefined;
  /** What the person did last. */
  #reported: EngineTarget | undefined;
  /** Where the video was when last checked. */
  #last: (PlayerState & { atMs: number }) | undefined;
  #awaitingUntilMs = Number.NEGATIVE_INFINITY;
  #stalledSinceMs: number | undefined;
  #driftMs = 0;
  #leading = false;
  /** The person is moving through the video and has not arrived yet. */
  #personSeeking = false;
  #seekingToMs = Number.NaN;

  constructor(
    private readonly adapter: PlayerAdapter,
    private readonly events: EngineEvents,
    private readonly now: () => number = Date.now,
  ) {
    adapter.onChange(() => this.#onPlayerChange());
  }

  /** How far this video is ahead of the party. */
  get driftMs(): number {
    return this.#driftMs;
  }

  setTarget(target: EngineTarget, canControl: boolean): void {
    this.#canControl = canControl;
    this.#target = target;
    // After two quick actions, the reply to the first one must not undo the second.
    if (this.#confirms(target)) this.#awaitingUntilMs = Number.NEGATIVE_INFINITY;
    this.tick();
  }

  /** Makes this video's current state the party's, instead of following it. */
  lead(): void {
    this.#leading = true;
    this.tick();
  }

  /** Call about twice per second. */
  tick(): void {
    const now = this.now();
    const state = this.adapter.getState();
    this.#reportPresence(state, now);
    if (!state || this.adapter.isAdPlaying()) {
      this.#last = undefined;
      return;
    }
    if (this.#leading) {
      this.#leading = false;
      this.#rate = state.rate;
      this.#last = { ...state, atMs: now };
      const playback = {
        paused: state.paused,
        positionMs: Number.isFinite(state.durationMs) ? state.positionMs : 0,
        rate: Math.min(4, Math.max(0.25, state.rate)),
      };
      // Used until the party's first state arrives, so nothing done meanwhile is lost.
      this.#target = { playback, atMs: now, seq: -1, held: false };
      this.#canControl = true;
      this.#report(playback, now);
      return;
    }
    if (!this.#target) return;
    if (this.#personSeeking) {
      // On a slow connection, tell the others early so everyone loads at the same time.
      const settled = Math.abs(state.positionMs - this.#seekingToMs) < 1;
      this.#seekingToMs = state.positionMs;
      if (!state.seeking || settled) this.#onPlayerChange(true);
      return;
    }
    const jumped = Number.isFinite(state.durationMs) && this.#leftTimeline(state, now);
    if (jumped || this.#personToggled(state, now)) {
      this.#onPlayerChange();
      return;
    }
    this.#last = { ...state, atMs: now };
    if (now < this.#awaitingUntilMs) return;
    const target = this.#target;
    const shouldPause = target.playback.paused || target.held;
    const live = !Number.isFinite(state.durationMs);
    const expected = Math.min(expectedPosition(target, now), live ? Infinity : state.durationMs);
    this.#driftMs = live ? 0 : state.positionMs - expected;

    if (state.ended && expected >= state.durationMs - 1000) return;
    if (state.paused !== shouldPause) {
      if (this.#commandedPause !== shouldPause) this.#setPaused(shouldPause);
    } else if (this.#blocked && !state.paused) {
      this.#setBlocked(false);
    }
    if (live) return;

    if (shouldPause) {
      this.#setRate(target.playback.rate);
      if (Math.abs(this.#driftMs) > PAUSED_TOLERANCE_MS) this.#seek(expected, now);
      return;
    }
    this.#correctDrift(target, state, expected, now);
  }

  destroy(): void {
    if (this.#target && this.#correcting) this.#setRate(this.#target.playback.rate);
    this.adapter.destroy();
  }

  #correctDrift(target: EngineTarget, state: PlayerState, expected: number, now: number): void {
    const drift = Math.abs(this.#driftMs);
    if (state.stalled) return;
    if (drift > SEEK_ABOVE_MS) {
      this.#correcting = false;
      this.#setRate(target.playback.rate);
      this.#seek(expected, now);
      return;
    }
    if (drift > START_CORRECTING_MS) this.#correcting = true;
    if (drift < STOP_CORRECTING_MS) this.#correcting = false;
    this.#setRate(
      this.#correcting ? correctionRate(this.#driftMs, target.playback.rate) : target.playback.rate,
    );
  }

  /** Decides whether a change came from the person or from us. */
  #onPlayerChange(settled = false): void {
    const now = this.now();
    const state = this.adapter.getState();
    this.#reportPresence(state, now);
    if (!state || this.adapter.isAdPlaying()) {
      this.#last = undefined;
      return;
    }
    if (!this.#target || state.ended) return;
    const target = this.#target;
    const live = !Number.isFinite(state.durationMs);
    const left = !live && this.#leftTimeline(state, now);
    // Dragging the time bar causes many jumps. Only the last one matters.
    if (!settled && state.seeking && (left || this.#personSeeking)) {
      this.#personSeeking = true;
      return;
    }
    const jumped = left || this.#personSeeking;
    this.#personSeeking = false;
    // Compared with this video's own past, because the newest target may not be applied yet.
    const pausedChanged = this.#personToggled(state, now);
    this.#last = { ...state, atMs: now };
    const rateChanged = Math.abs(state.rate - this.#rate) > 0.001;
    if (!pausedChanged && !rateChanged && !jumped) return;
    // Pressing play while the party waits says "play when ready". It does not undo the wait.
    const intended = pausedChanged ? state.paused : target.playback.paused;
    const nothingNew = intended === target.playback.paused && !jumped && !rateChanged;
    if (!this.#canControl || nothingNew) {
      this.tick();
      return;
    }
    const rate = rateChanged ? Math.min(4, Math.max(0.25, state.rate)) : target.playback.rate;
    this.#rate = state.rate;
    this.#correcting = false;
    const positionMs = live ? 0 : Math.max(0, state.positionMs);
    this.#report({ paused: intended, positionMs, rate }, now);
  }

  #report(playback: Playback, now: number): void {
    this.#reported = { playback, atMs: now, seq: 0, held: false };
    this.#awaitingUntilMs = now + CONFIRM_MS;
    this.events.onLocalChange(playback);
  }

  #confirms(target: EngineTarget): boolean {
    const mine = this.#reported;
    if (!mine) return true;
    const now = this.now();
    return (
      target.playback.paused === mine.playback.paused &&
      target.playback.rate === mine.playback.rate &&
      Math.abs(expectedPosition(target, now) - expectedPosition(mine, now)) < LOCAL_SEEK_MS
    );
  }

  /** True when the position is one that neither playing nor our own seek explains. */
  #leftTimeline(state: PlayerState, now: number): boolean {
    const last = this.#last;
    // A different length means a different video or an ad, not a jump.
    if (!last || Math.abs(last.durationMs - state.durationMs) > 1000) return false;
    const { positionMs } = state;
    if (now - this.#seekedAtMs < SEEK_COOLDOWN_MS) {
      const elapsed = (now - this.#seekedAtMs) * Math.max(1, state.rate);
      const start = this.#seekedToMs - LOCAL_SEEK_MS;
      if (positionMs > start && positionMs < this.#seekedToMs + elapsed + LOCAL_SEEK_MS) {
        return false;
      }
    }
    // Loading can hold a video back, so anything up to normal speed is expected.
    const furthest = last.positionMs + (now - last.atMs) * Math.max(1, state.rate);
    return positionMs < last.positionMs - LOCAL_SEEK_MS || positionMs > furthest + LOCAL_SEEK_MS;
  }

  /** True when the video was paused or started, and not by us. */
  #personToggled(state: PlayerState, now: number): boolean {
    const commanded = this.#commandedPause;
    if (commanded !== undefined) {
      const obeyed = state.paused === commanded;
      if (obeyed || now - this.#commandedAtMs > COMMAND_SETTLE_MS) {
        this.#commandedPause = undefined;
        if (this.#last) this.#last.paused = state.paused;
      }
      return false;
    }
    return this.#last !== undefined && state.paused !== this.#last.paused;
  }

  #reportPresence(state: PlayerState | undefined, now: number): void {
    let presence: Presence = 'ready';
    if (this.adapter.isAdPlaying()) presence = 'ad';
    else if (!state) presence = 'no-video';
    else if (state.stalled && !state.ended) {
      this.#stalledSinceMs ??= now;
      if (now - this.#stalledSinceMs > STALL_REPORT_MS) presence = 'buffering';
      else presence = this.#presence === 'buffering' ? 'buffering' : 'ready';
    } else {
      this.#stalledSinceMs = undefined;
    }
    if (presence === this.#presence) return;
    this.#presence = presence;
    this.events.onPresence(presence);
  }

  #setPaused(paused: boolean): void {
    this.#commandedAtMs = this.now();
    this.#commandedPause = paused;
    if (paused) {
      this.adapter.pause();
      return;
    }
    this.adapter.play().then(
      () => this.#setBlocked(false),
      (error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          this.#setBlocked(true);
        }
      },
    );
  }

  #seek(positionMs: number, now: number): void {
    // Seeking again before the video has loaded would only make it slower.
    if (now - this.#seekedAtMs < SEEK_COOLDOWN_MS) return;
    this.#seekedAtMs = now;
    this.#seekedToMs = positionMs;
    this.adapter.seek(positionMs);
  }

  #setRate(rate: number): void {
    if (Math.abs(rate - this.#rate) < 0.005) return;
    this.#rate = rate;
    this.adapter.setRate(rate);
  }

  #setBlocked(blocked: boolean): void {
    if (blocked === this.#blocked) return;
    this.#blocked = blocked;
    this.events.onBlocked(blocked);
  }
}
