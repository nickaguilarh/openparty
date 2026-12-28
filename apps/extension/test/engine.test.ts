import type { Playback, Presence } from '@openparty/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayerAdapter, PlayerState } from '../src/adapters/types.ts';
import { SyncEngine } from '../src/sync/engine.ts';

let now = 0;

/** A simulated player that plays, drifts and reacts like a real one. */
class FakePlayer implements PlayerAdapter {
  state: PlayerState = {
    paused: true,
    positionMs: 0,
    rate: 1,
    durationMs: 3_600_000,
    stalled: false,
    seeking: false,
    ended: false,
  };
  ad = false;
  blocked = false;
  speedError = 1;
  seeks = 0;
  factor = 1;
  #callback = () => {};
  advance(ms: number) {
    if (!this.state.paused && !this.state.stalled) {
      this.state.positionMs += ms * this.state.rate * this.speedError;
    }
  }
  change(update: Partial<PlayerState>) {
    Object.assign(this.state, update);
    this.#callback();
  }
  visibleArea = () => 1;
  getState = () => ({ ...this.state });
  async play() {
    if (this.blocked) throw new DOMException('', 'NotAllowedError');
    this.change({ paused: false });
  }
  pause = () => this.change({ paused: true });
  seek(positionMs: number) {
    this.seeks++;
    this.change({ positionMs });
  }
  setRate = (rate: number) => this.change({ rate });
  setVolumeFactor = (factor: number) => {
    this.factor = factor;
  };
  isAdPlaying = () => this.ad;
  onChange(callback: () => void) {
    this.#callback = callback;
  }
  destroy() {}
}

let player: FakePlayer;
let engine: SyncEngine;
let local: Playback[];
let presence: Presence[];
let blocked: boolean[];
let seq = 0;

const run = (ms: number) => {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    now += 100;
    player.advance(100);
    if (now % 500 === 0) engine.tick();
  }
};
const target = (positionMs: number, paused = false, held = false, canControl = true) =>
  engine.setTarget(
    { playback: { paused, positionMs, rate: 1 }, atMs: now, seq: ++seq, held },
    canControl,
  );

beforeEach(() => {
  now = 1_000_000;
  player = new FakePlayer();
  local = [];
  presence = [];
  blocked = [];
  engine = new SyncEngine(
    player,
    {
      onLocalChange: (playback) => local.push(playback),
      onPresence: (value) => presence.push(value),
      onBlocked: (value) => blocked.push(value),
    },
    () => now,
  );
});

describe('SyncEngine', () => {
  it('starts and jumps to the party position without reporting it as a local change', () => {
    target(60_000);
    run(3000);
    expect(player.state.paused).toBe(false);
    expect(Math.abs(engine.driftMs)).toBeLessThan(250);
    expect(local).toEqual([]);
  });

  it('keeps a badly drifting player under 500 ms for 10 minutes without seeking', () => {
    target(0);
    run(3000);
    player.seeks = 0;
    player.speedError = 1.004;
    let worst = 0;
    for (let i = 0; i < 1200; i++) {
      run(500);
      worst = Math.max(worst, Math.abs(engine.driftMs));
    }
    expect(worst).toBeLessThan(500);
    expect(player.seeks).toBe(0);
    expect(local).toEqual([]);
  });

  it('reports pause, seek and speed made by the person', () => {
    target(0);
    run(3000);
    player.change({ paused: true });
    expect(local.at(-1)).toMatchObject({ paused: true });
    target(player.state.positionMs, true);
    run(1500);
    player.change({ positionMs: 500_000 });
    expect(local.at(-1)).toMatchObject({ positionMs: 500_000, paused: true });
    target(500_000, true);
    run(1500);
    player.change({ rate: 1.5 });
    expect(local.at(-1)).toMatchObject({ rate: 1.5 });
  });

  it('does not mistake a target it has not applied yet for a click', () => {
    target(0, true);
    run(1000);
    player.change({ positionMs: 60_000, seeking: true });
    player.state.seeking = false;
    const { playback } = { playback: { paused: false, positionMs: 60_000, rate: 1 } };
    player.play = async () => {};
    engine.setTarget({ playback, atMs: now, seq: ++seq, held: false }, true);
    local.length = 0;
    player.change({});
    expect(local.filter((change) => change.paused)).toEqual([]);
  });

  it('keeps the second of two quick actions when the first is confirmed', () => {
    target(0, true);
    run(1000);
    player.change({ positionMs: 500_000 });
    player.change({ paused: false });
    expect(local.at(-1)).toMatchObject({ paused: false, positionMs: 500_000 });
    target(500_000, true);
    run(500);
    expect(player.state.paused).toBe(false);
    target(500_500);
    run(500);
    expect(player.state.paused).toBe(false);
  });

  it('starts a party from what the host is watching', () => {
    player.state.positionMs = 40_000;
    engine.lead();
    expect(local).toEqual([{ paused: true, positionMs: 40_000, rate: 1 }]);
    player.change({ positionMs: 90_000 });
    expect(local.at(-1)).toMatchObject({ positionMs: 90_000 });
  });

  it('plays when ready if someone presses play during a wait', () => {
    target(0, true, true);
    run(1000);
    player.change({ paused: false });
    expect(local.at(-1)).toMatchObject({ paused: false });
  });

  it('reports a seek made right after the party started playing', () => {
    target(0);
    run(200);
    player.change({ positionMs: 300_000 });
    expect(local.at(-1)).toMatchObject({ positionMs: 300_000, paused: false });
  });

  it('reports a slow seek once, without waiting for it to load', () => {
    target(0);
    run(3000);
    player.change({ positionMs: 200_000, seeking: true, stalled: true });
    expect(local).toEqual([]);
    player.change({ positionMs: 300_000, seeking: true, stalled: true });
    run(1500);
    expect(local).toHaveLength(1);
    target(300_000, false, true);
    player.change({ seeking: false });
    run(1000);
    expect(local).toHaveLength(1);
    expect(local[0]).toMatchObject({ paused: false, positionMs: 300_000 });
  });

  it('does not undo a local change while waiting for the host', () => {
    target(0);
    run(3000);
    player.change({ paused: true });
    run(1000);
    expect(player.state.paused).toBe(true);
  });

  it('reverts changes when only the host may control playback', () => {
    target(0, false, false, false);
    run(3000);
    player.change({ paused: true });
    run(1500);
    expect(local).toEqual([]);
    expect(player.state.paused).toBe(false);
  });

  it('leaves ads alone and reports them', () => {
    target(0);
    run(3000);
    player.ad = true;
    player.change({ positionMs: 0 });
    run(5000);
    expect(presence.at(-1)).toBe('ad');
    expect(local).toEqual([]);
    player.ad = false;
    run(1000);
    expect(presence.at(-1)).toBe('ready');
  });

  it('reports slow loading, but not a brief one', () => {
    target(0);
    run(3000);
    player.change({ stalled: true });
    run(800);
    expect(presence).not.toContain('buffering');
    run(1500);
    expect(presence.at(-1)).toBe('buffering');
  });

  it('stays paused while the party waits for someone', () => {
    target(10_000, false, true);
    run(2000);
    expect(player.state.paused).toBe(true);
    player.change({ paused: false });
    run(1500);
    expect(player.state.paused).toBe(true);
    expect(local).toEqual([]);
  });

  it('says when the browser needs a click', async () => {
    player.blocked = true;
    target(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(blocked).toEqual([true]);
  });
});
