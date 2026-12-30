import { randomToken } from '@openparty/protocol';
import { browser } from 'wxt/browser';
import { parseWebUrl } from '../adapters/registry.ts';
import {
  type Reply,
  type Request,
  type RequestError,
  tell,
  WAITING,
  WAITING_MS,
  waitingSchema,
} from '../requests.ts';
import { clearSession, loadSession, type Session, saveSession } from '../session.ts';
import { bringForward, exists, hasAccess, inject, show } from './tabs.ts';

/** An offscreen document that stops sooner than this after starting would only stop again. */
const HEALTHY_MS = 5000;

const OK: Reply = { ok: true };
const no = (error: RequestError): Reply => ({ ok: false, error });

/** One change at a time, so two events cannot both start from the same old session. */
let queue: Promise<unknown> = Promise.resolve();
export function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch((error) => console.error('[OpenParty]', error));
  return result;
}

const isRunning = (): Promise<boolean> => browser.offscreen.hasDocument();

/** Starts the party described by this session. The document reads it on its own. */
async function run(session: Session): Promise<void> {
  if (await isRunning()) await browser.offscreen.closeDocument();
  await saveSession({ ...session, state: 'on', startedMs: Date.now() });
  await browser.offscreen.createDocument({
    url: '/offscreen.html',
    reasons: ['USER_MEDIA', 'WEB_RTC'],
    justification: 'Keeps the party and its call connected while you move between pages.',
  });
}

export async function closeParty(): Promise<void> {
  await browser.action.setBadgeText({ text: '' });
  if (await isRunning()) await browser.offscreen.closeDocument();
}

const withoutTab = ({ tabId: _, ...session }: Session): Session => session;

async function useTab(session: Session, tabId: number): Promise<void> {
  await saveSession({ ...session, tabId });
  await tell({ type: 'tab', tabId });
}

/**
 * Brings back a party whose offscreen document is gone. Manual codes work once, so that one is
 * over. Returns whether there is a party.
 */
async function recover(session: Session | undefined): Promise<boolean> {
  if (session?.state !== 'on') return false;
  if (await isRunning()) return true;
  if (session.mode === 'manual' || !session.invite) {
    await clearSession();
    await closeParty();
    return false;
  }
  if (Date.now() - session.startedMs < HEALTHY_MS) {
    await saveSession({ ...withoutTab(session), state: 'away' });
    await closeParty();
    return false;
  }
  await run(session);
  return true;
}

async function carryOut(request: Request): Promise<Reply> {
  if (request.type === 'askDevices') {
    await browser.tabs.create({ url: browser.runtime.getURL('/allow.html') });
    return OK;
  }
  if (request.type === 'granted') {
    const waiting = await takeWaiting();
    if (waiting) return carryOut(waiting);
    // The event of the browser came first and did it.
    return (await recover(await loadSession())) ? OK : no('failed');
  }
  const session = await loadSession();
  const { type } = request;
  if (type === 'check') return (await recover(session)) ? OK : no('none');
  if (type === 'start' || type === 'join') {
    if (await recover(session)) return no('busy');
    const { tabId } = request;
    await run({
      id: randomToken(),
      state: 'on',
      ...(type === 'start'
        ? { mode: request.mode, role: 'host' }
        : {
            mode: isRelay(request.code) ? 'relay' : 'manual',
            role: 'guest',
            invite: request.code,
          }),
      alone: type === 'start',
      ...(tabId === undefined ? {} : { tabId }),
      startedMs: 0,
    });
    return OK;
  }
  if (!session) return no('none');
  if (type === 'forget') {
    await clearSession();
    await closeParty();
    return OK;
  }
  if (type === 'resume') {
    if (await recover(session)) return no('busy');
    const { tabId } = request;
    const url = parseWebUrl(session.video?.url);
    const opened = url && (await hasAccess(url)) ? await show(url, tabId) : tabId;
    await run({ ...withoutTab(session), ...(opened === undefined ? {} : { tabId: opened }) });
    return OK;
  }
  if (type === 'openVideo') {
    const url = parseWebUrl(session.video?.url);
    if (!url) return no('none');
    if (!(await hasAccess(url))) {
      // Only the popup can ask for a site. Not every browser lets us open it.
      await browser.action.openPopup?.().catch(() => {});
      return no('access');
    }
    const own = session.tabId;
    const tabId = await show(url, own !== undefined && (await exists(own)) ? own : request.tabId);
    if (tabId !== undefined) await useTab(session, tabId);
    return OK;
  }
  if (type === 'useTab') {
    await useTab(session, request.tabId);
    await attach(request.tabId);
    return OK;
  }
  if (session.tabId === undefined) return no('none');
  await bringForward(session.tabId);
  return OK;
}

const isRelay = (code: string) => /(^|#)\s*op1r\./.test(code);

/** What the popup wanted when the browser asked about a site. Taken once, by whoever is first. */
async function takeWaiting(): Promise<Request | undefined> {
  const stored = await browser.storage.session.get(WAITING);
  await browser.storage.session.remove(WAITING);
  const waiting = waitingSchema.safeParse(stored[WAITING]).data;
  if (!waiting || Date.now() - waiting.atMs > WAITING_MS) return undefined;
  const allowed = await browser.permissions.contains({ origins: waiting.origins });
  return allowed ? waiting.request : undefined;
}

export const accessGranted = () =>
  inTurn(async () => {
    const waiting = await takeWaiting();
    if (waiting) await carryOut(waiting);
  });

export const answer = (request: Request): Promise<Reply> =>
  inTurn(async () => {
    try {
      return await carryOut(request);
    } catch (error) {
      console.error('[OpenParty]', error);
      return no('failed');
    }
  });

/** Puts our script in the tab, and tells the party whether the chat will be there. */
export async function attach(tabId: number): Promise<void> {
  await tell({ type: 'page', usable: await inject(tabId) });
}

// Events of the browser

const withTab = (tabId: number, task: (session: Session) => Promise<unknown>) =>
  inTurn(async () => {
    const session = await loadSession();
    if (session?.state === 'on' && session.tabId === tabId) await task(session);
  });

export const tabLoaded = (tabId: number) =>
  withTab(tabId, async (session) => {
    if (await recover(session)) await attach(tabId);
  });

export const tabClosed = (tabId: number) =>
  withTab(tabId, async (session) => {
    await saveSession(withoutTab(session));
    await tell({ type: 'tab' });
  });

export const tabReplaced = (added: number, removed: number) =>
  withTab(removed, async (session) => {
    await useTab(session, added);
    await attach(added);
  });

/** The script in the video tab lost the party. */
export const revive = (tabId: number) =>
  withTab(tabId, async (session) => {
    const running = await isRunning();
    // A party that starts again attaches to the tab on its own.
    if ((await recover(session)) && running) await attach(tabId);
  });
