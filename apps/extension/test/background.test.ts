import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../src/session.ts';

/** The parts of the browser that the background uses, enough to follow what it does. */
const { state, browser } = vi.hoisted(() => {
  const state = {
    session: {} as Record<string, unknown>,
    running: false,
    allowed: true,
    tabs: new Map<number, string>(),
    injected: [] as number[],
    news: [] as unknown[],
  };
  const browser = {
    storage: {
      session: {
        get: async (key: string) => ({ [key]: state.session[key] }),
        set: async (values: object) => void Object.assign(state.session, structuredClone(values)),
        remove: async (key: string) => void delete state.session[key],
      },
      local: { get: async () => ({}) },
    },
    offscreen: {
      hasDocument: async () => state.running,
      createDocument: async () => {
        state.running = true;
      },
      closeDocument: async () => {
        state.running = false;
      },
    },
    action: { setBadgeText: async () => {}, openPopup: async () => {} },
    permissions: { contains: async () => state.allowed },
    runtime: {
      sendMessage: async ({ news }: { news: unknown }) => void state.news.push(news),
    },
    scripting: {
      executeScript: async ({ target }: { target: { tabId: number } }) =>
        void state.injected.push(target.tabId),
    },
    tabs: {
      get: async (id: number) => {
        const url = state.tabs.get(id);
        if (!url) throw new Error('No tab');
        return { id, url };
      },
      update: async (id: number, { url }: { url?: string }) => {
        if (url) state.tabs.set(id, url);
        return { id };
      },
    },
  };
  return { state, browser };
});
vi.mock('wxt/browser', () => ({ browser }));

const { accessGranted, answer, revive, tabClosed, tabLoaded } = await import(
  '../src/background/party.ts'
);
const { runErrand } = await import('../src/background/errands.ts');
const session = () => state.session.party as Session | undefined;
const change = (values: Partial<Session>) => {
  state.session.party = { ...session(), ...values };
};
const start = (mode: 'relay' | 'manual' = 'relay') => answer({ type: 'start', tabId: 1, mode });
/** Started long enough ago that stopping does not look like failing to start. */
const settled = { startedMs: 1, invite: 'op1r.code' };

beforeEach(() => {
  Object.assign(state, { session: {}, running: false, allowed: true, injected: [], news: [] });
  state.tabs = new Map([[1, 'https://example.org/watch']]);
});

describe('starting and coming back', () => {
  it('has one party at a time', async () => {
    expect(await start()).toEqual({ ok: true });
    expect(session()).toMatchObject({ role: 'host', tabId: 1, state: 'on' });
    const join = await answer({ type: 'join', code: 'op1r.other' });
    expect(join).toEqual({ ok: false, error: 'busy' });
  });

  it('brings back a party whose hidden page is gone', async () => {
    await start();
    change(settled);
    state.running = false;
    await revive(1);
    expect(state.running).toBe(true);
    expect(session()?.invite).toBe('op1r.code');
  });

  it('gives up on one that stops as soon as it starts, but keeps the invite', async () => {
    await start();
    change({ invite: 'op1r.code' });
    state.running = false;
    await revive(1);
    expect(state.running).toBe(false);
    expect(session()).toMatchObject({ state: 'away', invite: 'op1r.code' });
    expect(await answer({ type: 'resume', tabId: 1 })).toEqual({ ok: true });
    expect(state.running).toBe(true);
  });

  it('forgets a party with manual codes, which work once', async () => {
    await start('manual');
    change({ startedMs: 1 });
    state.running = false;
    expect(await answer({ type: 'check' })).toEqual({ ok: false, error: 'none' });
    expect(session()).toBeUndefined();
  });

  it.each([true, false])(
    'uses a request that waited for a site only if allowed: %s',
    async (allowed) => {
      const request = { type: 'start', tabId: 1, mode: 'relay' };
      state.session.waiting = { request, origins: ['*://example.org/*'], atMs: Date.now() };
      state.allowed = allowed;
      // The popup and the event of the browser can both bring the answer.
      await Promise.all([accessGranted(), answer({ type: 'granted' })]);
      expect(state.running).toBe(allowed);
      expect(state.session.waiting).toBeUndefined();
    },
  );
});

describe('the tab of the party', () => {
  it('gets the chat each time it loads, and no other tab does', async () => {
    await start();
    await tabLoaded(2);
    expect(state.injected).toEqual([]);
    await tabLoaded(1);
    expect(state.injected).toEqual([1]);
    expect(state.news).toEqual([{ type: 'page', usable: true }]);
  });

  it('is forgotten when it closes, and the party is told', async () => {
    await start();
    await tabClosed(1);
    expect(session()?.state).toBe('on');
    expect(session()?.tabId).toBeUndefined();
    expect(state.news).toEqual([{ type: 'tab' }]);
  });

  it('opens the shared video only with access to its site', async () => {
    await answer({ type: 'join', code: 'op1r.code', tabId: 1 });
    change({ video: { url: 'https://film.example/1', title: 'Film' } });
    state.allowed = false;
    expect(await answer({ type: 'openVideo' })).toEqual({ ok: false, error: 'access' });
    state.allowed = true;
    expect(await answer({ type: 'openVideo' })).toEqual({ ok: true });
    expect(state.tabs.get(1)).toBe('https://film.example/1');
  });
});

it('clears everything after leaving, and keeps the invite after closing the tab', async () => {
  await start();
  change(settled);
  const id = session()?.id ?? '';
  await runErrand({ type: 'ended', id: 'an older party', away: false });
  expect(state.running).toBe(true);
  await runErrand({ type: 'ended', id, away: true });
  expect(state.running).toBe(false);
  expect(session()).toMatchObject({ state: 'away', invite: 'op1r.code' });
  await runErrand({ type: 'ended', id, away: false });
  expect(session()).toBeUndefined();
});
