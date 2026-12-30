import { browser } from 'wxt/browser';
import { z } from 'zod';

const KEY = 'party';

/**
 * The party, kept by the browser in memory until it closes. It holds the invite, so it never goes
 * to `storage.local`, to a log, or to anything running in the page.
 */
export const sessionSchema = z.object({
  /** Tells messages about an older party apart. */
  id: z.string(),
  /** `away`: we left because the tab was closed, and can come back. */
  state: z.enum(['on', 'away']),
  mode: z.enum(['relay', 'manual']),
  role: z.enum(['host', 'guest']),
  /** With manual codes, the host's code until a guest uses it. Then it is empty. */
  invite: z.string().optional(),
  /** Lets a host who was alone take their place again. */
  identity: z.string().optional(),
  alone: z.boolean(),
  tabId: z.number().optional(),
  /** What the party watches. */
  video: z.object({ url: z.string(), title: z.string() }).optional(),
  /** When the offscreen document last started, to notice one that keeps failing. */
  startedMs: z.number(),
});
export type Session = z.infer<typeof sessionSchema>;

export async function loadSession(): Promise<Session | undefined> {
  return sessionSchema.safeParse((await browser.storage.session.get(KEY))[KEY]).data;
}

export const saveSession = (session: Session): Promise<void> =>
  browser.storage.session.set({ [KEY]: session });

export const clearSession = (): Promise<void> => browser.storage.session.remove(KEY);
