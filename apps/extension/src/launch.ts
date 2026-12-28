import { browser } from 'wxt/browser';

const KEY = 'party';

/** What the popup tells the party window. Kept in memory by the browser, not on disk. */
export interface Launch {
  windowId?: number;
  tabId?: number;
  tabUrl?: string;
  tabTitle?: string;
  invite?: string;
}

export const loadLaunch = async (): Promise<Launch | undefined> =>
  (await browser.storage.session.get(KEY))[KEY] as Launch | undefined;

export const clearLaunch = () => browser.storage.session.remove(KEY);

/** Returns true if a party window was already open, after bringing it to the front. */
export async function focusParty(): Promise<boolean> {
  const windowId = (await loadLaunch())?.windowId;
  if (windowId === undefined) return false;
  try {
    await browser.windows.update(windowId, { focused: true });
    return true;
  } catch {
    return false;
  }
}

export async function openParty(launch: Launch): Promise<void> {
  await browser.storage.session.set({ [KEY]: launch });
  const created = await browser.windows.create({
    url: browser.runtime.getURL('/party.html'),
    type: 'popup',
    width: 400,
    height: 760,
  });
  await browser.storage.session.set({ [KEY]: { ...launch, windowId: created?.id } });
}
