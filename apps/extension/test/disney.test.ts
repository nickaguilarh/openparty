import { describe, expect, it } from 'vitest';
import { TimelineClock } from '../src/adapters/disney/clock.ts';

describe('Disney+ time bar', () => {
  it('gets closer than the whole seconds it shows', () => {
    const clock = new TimelineClock();
    // The film is 100.9 s ahead of the video's clock, and the bar rounds down.
    for (const videoTime of [10, 11.5, 12.05]) {
      clock.read(Math.floor(videoTime + 100.9), videoTime);
    }
    expect(clock.offset).toBeCloseTo(100.9, 0);
    expect(clock.offset).toBeGreaterThan(100.4);
  });

  it('lets go of a reading that was too high', () => {
    const clock = new TimelineClock();
    clock.read(111, 10);
    for (let second = 1; second <= 60; second++) clock.read(110 + second, 10 + second);
    expect(clock.offset).toBe(100);
  });

  it('keeps counting when the bar stops updating', () => {
    const clock = new TimelineClock();
    clock.read(110, 10);
    clock.read(110, 40);
    expect(clock.offset).toBe(100);
  });

  it('ignores one odd figure, as while dragging the bar', () => {
    const clock = new TimelineClock();
    clock.read(110, 10);
    clock.read(900, 11);
    clock.read(400, 11);
    expect(clock.offset).toBe(100);
  });

  it('follows a new difference once two figures agree', () => {
    const clock = new TimelineClock();
    clock.read(110, 10);
    clock.read(141, 11);
    clock.read(142, 12);
    expect(clock.offset).toBe(130);
  });
});
