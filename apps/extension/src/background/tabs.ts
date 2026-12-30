import { browser } from 'wxt/browser';
import { originsFor, parseWebUrl, siteFor } from '../adapters/registry.ts';

/** `true` when the video tab has our script, so the chat is on its page. */
export async function inject(tabId: number): Promise<boolean> {
  try {
    const tab = await browser.tabs.get(tabId);
    const url = parseWebUrl(tab.url);
    if (!url) return false;
    if (siteFor(url).id === 'netflix') {
      await browser.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['/netflix-bridge.js'],
      });
    }
    await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['/player.js'],
    });
    return true;
  } catch (error) {
    // Expected when the tab shows a site we have no permission for.
    console.info('[OpenParty] Cannot use this page:', error);
    return false;
  }
}

export const hasAccess = (url: URL): Promise<boolean> =>
  browser.permissions.contains({ origins: originsFor(url) });

export const exists = (tabId: number): Promise<boolean> =>
  browser.tabs.get(tabId).then(
    () => true,
    () => false,
  );

/** Shows an address in this tab, or in a new one. Returns the tab. */
export async function show(url: URL, tabId: number | undefined): Promise<number | undefined> {
  if (tabId !== undefined && (await exists(tabId))) {
    await browser.tabs.update(tabId, { url: url.href, active: true });
    return tabId;
  }
  return (await browser.tabs.create({ url: url.href })).id;
}

export async function bringForward(tabId: number): Promise<void> {
  const windowId = (await browser.tabs.update(tabId, { active: true }))?.windowId;
  if (windowId !== undefined) await browser.windows.update(windowId, { focused: true });
}
