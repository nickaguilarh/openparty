import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTEMPT_MS, MAX_RETRIES, PAUSE_MS, Retries } from '../src/party/retries.ts';

describe('Retries', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = (connected = false) => {
    const actions = {
      connected: () => connected,
      again: vi.fn(async () => {}),
      gaveUp: vi.fn(),
      note: vi.fn(),
    };
    return { actions, retries: new Retries(actions) };
  };

  it('retries five times, then gives up once', async () => {
    const { actions, retries } = make();
    retries.watch();
    await vi.advanceTimersByTimeAsync((ATTEMPT_MS + PAUSE_MS) * (MAX_RETRIES + 3));
    expect(actions.again).toHaveBeenCalledTimes(MAX_RETRIES);
    expect(actions.gaveUp).toHaveBeenCalledTimes(1);
  });

  it('counts several errors from one attempt once', async () => {
    const { actions, retries } = make();
    retries.watch();
    expect(retries.fail()).toBe(true);
    expect(retries.fail()).toBe(true);
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    expect(actions.again).toHaveBeenCalledTimes(1);
    expect(retries.current).toBe(1);
  });

  it('stops once connected', async () => {
    const { actions, retries } = make(true);
    retries.watch();
    await vi.advanceTimersByTimeAsync(ATTEMPT_MS * 3);
    expect(actions.again).not.toHaveBeenCalled();
    expect(retries.fail()).toBe(false);
  });
});
