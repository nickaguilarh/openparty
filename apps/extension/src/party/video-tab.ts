import { type Browser, browser } from 'wxt/browser';
import { originsFor, parseWebUrl, siteFor } from '../adapters/registry.ts';
import { type FromPlayer, fromPlayerSchema, PLAYER_PORT, type ToPlayer } from '../messages.ts';

type Port = Browser.runtime.Port;
interface Frame {
  port: Port;
  area: number;
}

export interface VideoTabEvents {
  /** The page in the tab changed, for example to the next episode. */
  onPage: (page: { url: string; title: string }) => void;
  onMessage: (message: Exclude<FromPlayer, { type: 'frame' }>) => void;
  /** A frame with a video is now being controlled, or none is. */
  onActive: (active: boolean) => void;
  onClosed: () => void;
}

/** The browser tab with the video. Picks the frame with the largest player. */
export class VideoTab {
  tabId: number | undefined;
  #frames = new Map<number, Frame>();
  #active: number | undefined;
  #sidebar = true;

  constructor(private readonly events: VideoTabEvents) {
    browser.runtime.onConnect.addListener(this.#onConnect);
    browser.tabs.onUpdated.addListener(this.#onUpdated);
    browser.tabs.onRemoved.addListener(this.#onRemoved);
  }

  static hasAccess = (url: URL): Promise<boolean> =>
    browser.permissions.contains({ origins: originsFor(url) });
  /** Must be called directly from a click. */
  static requestAccess = (url: URL): Promise<boolean> =>
    browser.permissions.request({ origins: originsFor(url) });

  async attach(tabId: number): Promise<void> {
    this.detach();
    this.tabId = tabId;
    await this.#inject();
  }

  /** Opens a video, reusing the current tab when there is one. */
  async open(url: URL): Promise<void> {
    if (this.tabId !== undefined) {
      await browser.tabs.update(this.tabId, { url: url.href, active: true });
      return;
    }
    const normal = (await browser.windows.getAll({ windowTypes: ['normal'] })).at(-1);
    const tab = await browser.tabs.create({
      url: url.href,
      ...(normal?.id === undefined ? {} : { windowId: normal.id }),
    });
    this.tabId = tab.id;
  }

  send(message: ToPlayer): void {
    const frame = this.#active === undefined ? undefined : this.#frames.get(this.#active);
    if (frame) this.#post(frame.port, message);
  }

  showSidebar(visible: boolean): void {
    this.#sidebar = visible;
    const top = this.#frames.get(0);
    if (top) this.#post(top.port, { type: 'sidebar', visible });
  }

  detach(): void {
    for (const { port } of this.#frames.values()) port.disconnect();
    this.#frames.clear();
    this.#active = undefined;
    this.tabId = undefined;
  }

  close(): void {
    this.detach();
    browser.runtime.onConnect.removeListener(this.#onConnect);
    browser.tabs.onUpdated.removeListener(this.#onUpdated);
    browser.tabs.onRemoved.removeListener(this.#onRemoved);
  }

  async #inject(): Promise<void> {
    const tabId = this.tabId;
    if (tabId === undefined) return;
    try {
      const tab = await browser.tabs.get(tabId);
      const url = parseWebUrl(tab.url);
      if (!url) return;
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
    } catch (error) {
      // Expected when the tab shows a site we have no permission for.
      console.info('[OpenParty] Cannot use this page:', error);
    }
  }

  #onUpdated = (tabId: number, change: { status?: string }) => {
    if (tabId === this.tabId && change.status === 'complete') void this.#inject();
  };

  #onRemoved = (tabId: number) => {
    if (tabId !== this.tabId) return;
    this.detach();
    this.events.onClosed();
  };

  #onConnect = (port: Port) => {
    const { tab, frameId, id } = port.sender ?? {};
    if (port.name !== PLAYER_PORT || id !== browser.runtime.id) return;
    if (tab?.id !== this.tabId || frameId === undefined) return;
    this.#frames.set(frameId, { port, area: 0 });
    // The page's script restarted, so it must be told again to take control.
    if (frameId === this.#active) this.#active = undefined;
    if (frameId === 0) this.showSidebar(this.#sidebar);
    port.onMessage.addListener((raw: unknown) => {
      const message = fromPlayerSchema.safeParse(raw).data;
      if (message) this.#onMessage(frameId, message);
    });
    port.onDisconnect.addListener(() => {
      if (this.#frames.get(frameId)?.port !== port) return;
      this.#frames.delete(frameId);
      this.#choose();
    });
  };

  #onMessage(frameId: number, message: FromPlayer): void {
    if (message.type !== 'frame') {
      if (frameId === this.#active) this.events.onMessage(message);
      return;
    }
    const frame = this.#frames.get(frameId);
    if (!frame) return;
    frame.area = message.area;
    if (frameId === 0) this.events.onPage({ url: message.url, title: message.title });
    this.#choose();
  }

  #choose(): void {
    const best = [...this.#frames]
      .filter(([, frame]) => frame.area > 0)
      .sort(([, a], [, b]) => b.area - a.area)[0]?.[0];
    if (best === this.#active) return;
    this.send({ type: 'control', active: false });
    this.#active = best;
    this.send({ type: 'control', active: true });
    this.events.onActive(best !== undefined);
  }

  #post(port: Port, message: ToPlayer): void {
    try {
      port.postMessage(message);
    } catch {
      // The page is navigating; its script will connect again.
    }
  }
}
