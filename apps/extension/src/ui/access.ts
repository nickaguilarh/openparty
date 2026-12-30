import { browser } from 'wxt/browser';
import { originsFor } from '../adapters/registry.ts';
import { type Reply, type Request, request, WAITING, type Waiting } from '../requests.ts';

/**
 * Asks the browser for a site and then sends the request that needs it. Must be called directly
 * from a click in the popup, before waiting for anything else. The popup may close while the
 * browser asks; the background goes on without it.
 */
export async function requestWithAccess(url: URL, message: Request): Promise<Reply> {
  const origins = originsFor(url);
  const asking = browser.permissions.request({ origins });
  const waiting: Waiting = { request: message, origins, atMs: Date.now() };
  await browser.storage.session.set({ [WAITING]: waiting });
  if (await asking) return request({ type: 'granted' });
  await browser.storage.session.remove(WAITING);
  return { ok: false, error: 'access' };
}
